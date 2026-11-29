import type { Db } from '../database/db';
import { atomic } from './atomic';
import { addDays, dayOf, formatDay } from './dates';
import { clockOf, defaultRate, localTimestamp, MAX_DURATION_SECONDS, MAX_RANGE_DAYS, MAX_TIMER_SECONDS, parseClock, weekStart } from './time-math';
import type { Company, MoneyAmount, TimeEntryRow } from './types';
import { bool, day, decimal, fail, id, minor, optionalId, record, text } from './validate';
import { roundDiv } from './money';

const SELECT = `
  SELECT e.id, e.project_id AS projectId, e.task_id AS taskId, e.description, e.day AS date, e.start_at AS startAt, e.end_at AS endAt,
         e.seconds, e.running, e.billable, e.hourly_rate AS hourlyRate, e.currency, e.invoice_id AS invoiceId,
         e.created_at AS createdAt, e.updated_at AS updatedAt,
         p.name AS projectName, p.color AS projectColor, p.client_id AS clientId, c.name AS clientName,
         t.title AS taskTitle, i.number AS invoiceNumber
  FROM biz_time_entries e
  LEFT JOIN biz_projects p ON p.id = e.project_id
  LEFT JOIN biz_clients c ON c.id = p.client_id
  LEFT JOIN biz_tasks t ON t.id = e.task_id
  LEFT JOIN biz_invoices i ON i.id = e.invoice_id`;
// Newest day first; within a day the running timer, then the latest start, then duration-only entries.
const ORDER = 'ORDER BY e.day DESC, e.running DESC, e.start_at IS NULL, e.start_at DESC, e.id DESC';

/** No timed entry or timer can end later than this; used as "until stopped" for a running timer. */
const OPEN_END = Number.MAX_SAFE_INTEGER;

const toRow = (r: Record<string, unknown>): TimeEntryRow => ({ ...(r as unknown as TimeEntryRow), running: r.running === 1, billable: r.billable === 1 });

type CompanyRates = Pick<Company, 'defaultCurrency' | 'defaultHourlyRate'>;

export function createTimeStore(db: Db) {
  const one = db.prepare(`${SELECT} WHERE e.id = ?`);
  const inRange = db.prepare(`${SELECT} WHERE e.day BETWEEN ? AND ? ${ORDER}`);
  const runningRow = db.prepare(`${SELECT} WHERE e.running = 1`);
  const unbilledAll = db.prepare(`${SELECT} WHERE e.running = 0 AND e.billable = 1 AND e.invoice_id IS NULL ${ORDER}`);
  const forInvoice = db.prepare(`${SELECT} WHERE e.invoice_id = ? ${ORDER}`);
  const projectRow = db.prepare('SELECT id, currency, hourly_rate AS hourlyRate FROM biz_projects WHERE id = ?');
  const taskRow = db.prepare('SELECT id, project_id AS projectId FROM biz_tasks WHERE id = ?');
  // Timed entries (and the running timer, which lasts "until stopped") that intersect [start, end).
  const clashes = db.prepare(
    `SELECT id FROM biz_time_entries WHERE start_at IS NOT NULL AND id != ? AND start_at < ? AND (running = 1 OR end_at > ?) ORDER BY start_at LIMIT 1`,
  );
  const insert = db.prepare(
    `INSERT INTO biz_time_entries (project_id, task_id, description, day, start_at, end_at, seconds, running, billable, hourly_rate, currency, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const update = db.prepare(
    `UPDATE biz_time_entries SET project_id = ?, task_id = ?, description = ?, day = ?, start_at = ?, end_at = ?, seconds = ?, billable = ?, hourly_rate = ?,
       currency = ?, updated_at = ? WHERE id = ?`,
  );
  const stop = db.prepare('UPDATE biz_time_entries SET running = 0, end_at = ?, seconds = ?, updated_at = ? WHERE id = ? AND running = 1');
  const setInvoice = db.prepare('UPDATE biz_time_entries SET invoice_id = ?, updated_at = ? WHERE id = ?');
  const remove = db.prepare('DELETE FROM biz_time_entries WHERE id = ?');
  const weekTotal = db.prepare('SELECT COALESCE(SUM(seconds), 0) AS n FROM biz_time_entries WHERE running = 0 AND day BETWEEN ? AND ?');
  const unbilledMoney = db.prepare('SELECT seconds, hourly_rate AS rate, currency FROM biz_time_entries WHERE running = 0 AND billable = 1 AND invoice_id IS NULL');

  const map = (rows: unknown[]) => (rows as Record<string, unknown>[]).map(toRow);
  const get = (entryId: unknown): TimeEntryRow | null => {
    const row = one.get(id(entryId, 'time entry')) as Record<string, unknown> | undefined;
    return row ? toRow(row) : null;
  };
  const mustGet = (entryId: unknown): TimeEntryRow => get(entryId) ?? fail('That time entry no longer exists.');
  const running = (): TimeEntryRow | null => {
    const row = runningRow.get() as Record<string, unknown> | undefined;
    return row ? toRow(row) : null;
  };

  /** Refuses an interval that overlaps another timed entry or the running timer. */
  const checkOverlap = (start: number, end: number, excludeId: number | null) => {
    const hit = clashes.get(excludeId ?? 0, end, start) as { id: number } | undefined;
    if (!hit) return;
    const other = mustGet(hit.id);
    const what = other.running ? 'the running timer' : `"${other.projectName ?? (other.description || 'another entry')}"`;
    const when = `${clockOf(other.startAt!)}–${other.running ? 'now' : clockOf(other.endAt!)} on ${formatDay(other.date)}`;
    fail(`This overlaps ${what} (${when}). Time entries can't overlap.`);
  };

  /** Project, task, description, billable and rate: shared by timers and manual entries. */
  const cleanCommon = (input: Record<string, unknown>, company: CompanyRates) => {
    let projectId = optionalId(input.projectId, 'project');
    const taskId = optionalId(input.taskId, 'task');
    if (taskId != null) {
      const task = taskRow.get(taskId) as { id: number; projectId: number | null } | undefined;
      if (!task) fail('That task no longer exists.');
      if (task.projectId != null) {
        if (projectId == null) projectId = task.projectId;
        else if (projectId !== task.projectId) fail('That task belongs to a different project.');
      }
    }
    type ProjectRates = { id: number; currency: string; hourlyRate: number | null };
    const project = projectId == null ? null : ((projectRow.get(projectId) as ProjectRates | undefined) ?? fail('That project no longer exists.'));
    const rateRaw = input.hourlyRate;
    return {
      projectId,
      taskId,
      description: text(input.description, 'Description', 500),
      billable: input.billable == null ? true : bool(input.billable),
      currency: project?.currency ?? company.defaultCurrency,
      hourlyRate: rateRaw == null || rateRaw === '' ? defaultRate(project, company) : minor(rateRaw, 'Hourly rate'),
    };
  };

  /**
   * When a finished entry happened: start and end clock times on `date` (an end at or before the
   * start means it ran past midnight), or a plain duration in seconds.
   */
  const cleanTiming = (input: Record<string, unknown>) => {
    const date = day(input.date, 'Date', { required: true }) as string;
    const hasTimes = (input.startTime != null && input.startTime !== '') || (input.endTime != null && input.endTime !== '');
    if (hasTimes) {
      const start = parseClock(input.startTime);
      const end = parseClock(input.endTime);
      if (start == null) fail('Start time must be a time like 09:30.');
      if (end == null) fail('End time must be a time like 17:00.');
      if (start === end) fail('The end time is the same as the start time.');
      const startAt = localTimestamp(date, start);
      const endAt = end > start ? localTimestamp(date, end) : localTimestamp(addDays(date, 1), end);
      return { date, startAt, endAt, seconds: Math.round((endAt - startAt) / 1000) };
    }
    if (input.seconds == null || input.seconds === '') fail('Enter how long you worked, or a start and end time.');
    const seconds = decimal(input.seconds, 'Duration (seconds)', { min: 1, max: MAX_DURATION_SECONDS, places: 0 });
    return { date, startAt: null, endAt: null, seconds };
  };

  /** The running timer's new start, from a date and clock time; never in the future. */
  const cleanStart = (input: Record<string, unknown>, now: number): number | null => {
    if (input.startTime == null || input.startTime === '') return null;
    const date = day(input.startDate ?? dayOf(new Date(now)), 'Start date', { required: true }) as string;
    const minutes = parseClock(input.startTime) ?? fail('Start time must be a time like 09:30.');
    const startAt = localTimestamp(date, minutes);
    if (startAt > now) fail("A running timer can't start in the future.");
    if (now - startAt > MAX_TIMER_SECONDS * 1000) fail('A timer can run for at most 7 days. Add older time as a manual entry.');
    return startAt;
  };

  const lockedIfBilled = (e: TimeEntryRow) => {
    if (e.invoiceId != null) fail(`This time is billed on ${e.invoiceNumber ?? 'an invoice'}. Mark it as unbilled first to change it.`);
  };

  return {
    get,
    mustGet,
    running,
    /** Entries whose day is in [from, to], newest first. */
    list(range: unknown): TimeEntryRow[] {
      const r = record(range);
      const from = day(r.from, 'From', { required: true }) as string;
      const to = day(r.to, 'To', { required: true }) as string;
      if (to < from) fail('The end of the range is before its start.');
      if (addDays(from, MAX_RANGE_DAYS) < to) fail(`Pick a range of at most ${MAX_RANGE_DAYS} days.`);
      return map(inRange.all(from, to));
    },
    /** Finished billable entries that aren't on an invoice yet (every client), newest first. */
    unbilled: (): TimeEntryRow[] => map(unbilledAll.all()),
    forInvoice: (invoiceId: unknown): TimeEntryRow[] => map(forInvoice.all(id(invoiceId, 'invoice'))),

    /** Starts the timer now. Only one runs at a time. */
    start(input: unknown, opts: { company: CompanyRates; now?: number }): TimeEntryRow {
      const now = opts.now ?? Date.now();
      return atomic(db, () => {
        if (running()) fail('A timer is already running. Stop it before starting another.');
        const c = cleanCommon(record(input), opts.company);
        checkOverlap(now, OPEN_END, null);
        const { lastInsertRowid } = insert.run(c.projectId, c.taskId, c.description, dayOf(new Date(now)), now, null, 0, 1, c.billable ? 1 : 0, c.hourlyRate, c.currency, now, now);
        return mustGet(Number(lastInsertRowid));
      });
    },
    /** Changes what the running timer is for, or when it started. */
    updateRunning(input: unknown, opts: { company: CompanyRates; now?: number }): TimeEntryRow {
      const now = opts.now ?? Date.now();
      const r = running() ?? fail('No timer is running.');
      const i = record(input);
      const c = cleanCommon(i, opts.company);
      const startAt = cleanStart(i, now) ?? r.startAt!;
      checkOverlap(startAt, OPEN_END, r.id);
      update.run(c.projectId, c.taskId, c.description, dayOf(new Date(startAt)), startAt, null, 0, c.billable ? 1 : 0, c.hourlyRate, c.currency, now, r.id);
      return mustGet(r.id);
    },
    /** Stops the running timer, turning it into a finished entry. */
    stop(opts: { now?: number } = {}): TimeEntryRow {
      const now = opts.now ?? Date.now();
      const r = running() ?? fail('No timer is running.');
      const endAt = Math.max(now, r.startAt! + 1000);
      const seconds = Math.max(1, Math.round((endAt - r.startAt!) / 1000));
      if (seconds > MAX_TIMER_SECONDS) fail('This timer has been running for more than 7 days. Discard it and add the time as a manual entry instead.');
      stop.run(endAt, seconds, now, r.id);
      return mustGet(r.id);
    },
    /** Throws away the running timer without recording any time. */
    discard(): void {
      const r = running() ?? fail('No timer is running.');
      remove.run(r.id);
    },

    /**
     * Creates a finished entry, or updates one when `input.id` is set. On update, leaving out date,
     * times and duration keeps the entry's existing timing.
     */
    save(input: unknown, opts: { company: CompanyRates; now?: number }): TimeEntryRow {
      const now = opts.now ?? Date.now();
      const i = record(input);
      const existing = i.id != null ? mustGet(i.id) : null;
      if (existing?.running) fail('This timer is still running. Stop it first, or change it from the timer.');
      if (existing) lockedIfBilled(existing);
      const c = cleanCommon(i, opts.company);
      const keepTiming = existing && i.date === undefined && i.startTime === undefined && i.endTime === undefined && i.seconds === undefined;
      const t = keepTiming ? { date: existing.date, startAt: existing.startAt, endAt: existing.endAt, seconds: existing.seconds } : cleanTiming(i);
      return atomic(db, () => {
        if (t.startAt != null && t.endAt != null) checkOverlap(t.startAt, t.endAt, existing?.id ?? null);
        if (existing) {
          update.run(c.projectId, c.taskId, c.description, t.date, t.startAt, t.endAt, t.seconds, c.billable ? 1 : 0, c.hourlyRate, c.currency, now, existing.id);
          return mustGet(existing.id);
        }
        const { lastInsertRowid } = insert.run(c.projectId, c.taskId, c.description, t.date, t.startAt, t.endAt, t.seconds, 0, c.billable ? 1 : 0, c.hourlyRate, c.currency, now, now);
        return mustGet(Number(lastInsertRowid));
      });
    },
    remove(entryId: unknown): void {
      const e = mustGet(entryId);
      lockedIfBilled(e);
      remove.run(e.id);
    },
    /** Takes an entry off its invoice (the invoice itself isn't changed). */
    unbill(entryId: unknown, now = Date.now()): TimeEntryRow {
      const e = mustGet(entryId);
      if (e.invoiceId == null) fail("This time isn't billed.");
      setInvoice.run(null, now, e.id);
      return mustGet(e.id);
    },
    /** Links entries to the invoice they were billed on (callers validate the entries first). */
    markBilled(entryIds: number[], invoiceId: number, now = Date.now()): void {
      for (const e of entryIds) setInvoice.run(invoiceId, now, e);
    },
    /** Hours this week and the unbilled amount, for the Overview. */
    summary(today: string): { weekSeconds: number; unbilledSeconds: number; unbilled: MoneyAmount[] } {
      const from = weekStart(today);
      const weekSeconds = (weekTotal.get(from, addDays(from, 6)) as { n: number }).n;
      const exact = new Map<string, { total: bigint; count: number }>();
      let unbilledSeconds = 0;
      for (const r of unbilledMoney.all() as { seconds: number; rate: number; currency: string }[]) {
        unbilledSeconds += r.seconds;
        const m = exact.get(r.currency) ?? { total: 0n, count: 0 };
        m.total += BigInt(r.seconds) * BigInt(r.rate);
        m.count++;
        exact.set(r.currency, m);
      }
      const unbilled = [...exact.entries()]
        .map(([currency, m]) => ({ currency, amount: Number(roundDiv(m.total, 3600n)), count: m.count }))
        .sort((a, b) => b.amount - a.amount || a.currency.localeCompare(b.currency));
      return { weekSeconds, unbilledSeconds, unbilled };
    },
  };
}
export type TimeStore = ReturnType<typeof createTimeStore>;
