// Time-tracking maths: durations, hours with 3 decimals, week boundaries, the weekly report and CSV.
// Pure and free of Node/Electron imports: the renderer bundles it too. Money stays in integer
// minor units; durations are whole seconds.

import { addDays, daysBetween, formatDay } from './dates';
import { minorToInput, roundDiv } from './money';
import type { MoneyAmount, TimeEntryRow } from './types';

/** Longest entry typed as a plain duration, or with start and end times on one day. */
export const MAX_DURATION_SECONDS = 24 * 3600;
/** Longest a timer may run (someone may forget it over a weekend; they can fix it afterwards). */
export const MAX_TIMER_SECONDS = 7 * 24 * 3600;

// ---------- hours and money ----------

/** Seconds → thousandths of an hour, rounded half up: 5400 s → 1500 (1.5 h). */
export const milliHours = (seconds: number): number => Number(roundDiv(BigInt(Math.trunc(seconds)) * 1000n, 3600n));

/** Seconds → hours with at most 3 decimals: 5400 → 1.5, 100 → 0.028. */
export const hoursOf = (seconds: number): number => milliHours(seconds) / 1000;

/** Hours for an invoice line: 3 decimals, never below 0.001 (an invoice quantity must be above 0). */
export const invoiceQuantity = (seconds: number): number => Math.max(1, milliHours(seconds)) / 1000;

/** Rounds a duration up to a whole number of `minutes` (0 = no rounding): 61 min at 15 → 75 min. */
export function roundUpSeconds(seconds: number, minutes: number): number {
  if (!minutes || minutes <= 0) return seconds;
  const step = minutes * 60;
  return Math.ceil(seconds / step) * step;
}

/** What `seconds` at `hourlyRate` (minor units per hour) is worth, rounded to the nearest minor unit. */
export const timeAmount = (seconds: number, hourlyRate: number): number => Number(roundDiv(BigInt(Math.trunc(seconds)) * BigInt(Math.trunc(hourlyRate)), 3600n));

/** Whole seconds a timer started at `startAt` has been running at `now` (both ms). */
export const elapsedSeconds = (startAt: number, now: number): number => Math.max(0, Math.floor((now - startAt) / 1000));

/** An entry's length; a running timer counts up to `now`. */
export const entrySeconds = (e: Pick<TimeEntryRow, 'running' | 'startAt' | 'seconds'>, now: number): number =>
  e.running && e.startAt != null ? elapsedSeconds(e.startAt, now) : e.seconds;

// ---------- formatting and parsing ----------

const pad = (n: number) => String(n).padStart(2, '0');

/** 3900 → '1:05' (hours:minutes, seconds dropped). */
export function formatDuration(seconds: number): string {
  const minutes = Math.floor(Math.max(0, seconds) / 60);
  return `${Math.floor(minutes / 60)}:${pad(minutes % 60)}`;
}

/** 3905 → '1:05:05', for a ticking timer. */
export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 3600)}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

/** 5400 → '1.50' (decimal hours, 2 places, for reports). */
export const formatHours = (seconds: number): string => (Number(roundDiv(BigInt(Math.trunc(seconds)) * 100n, 3600n)) / 100).toFixed(2);

/**
 * Reads a typed duration: '1:30', '1.5', '1,5', '1.5h', '90m', '1h 30m', '2 hours'. Returns whole
 * seconds, or null if it isn't a duration above zero and at most 24 hours.
 */
export function parseDuration(input: string): number | null {
  const s = String(input ?? '')
    .trim()
    .toLowerCase();
  if (!s) return null;
  let seconds: number | null = null;
  let m: RegExpExecArray | null;
  if ((m = /^(\d{1,2}):([0-5]\d)(?::([0-5]\d))?$/.exec(s))) {
    seconds = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] ?? 0);
  } else if ((m = /^(\d{1,2}(?:[.,]\d{1,3})?)\s*(?:h|hrs?|hours?)?$/.exec(s))) {
    seconds = Math.round(Number(m[1].replace(',', '.')) * 3600);
  } else if ((m = /^(?:(\d{1,2}(?:[.,]\d{1,3})?)\s*(?:h|hrs?|hours?))?\s*(?:(\d{1,4})\s*(?:m|mins?|minutes?))?$/.exec(s)) && (m[1] || m[2])) {
    seconds = Math.round(Number((m[1] ?? '0').replace(',', '.')) * 3600) + Number(m[2] ?? 0) * 60;
  }
  return seconds != null && seconds > 0 && seconds <= MAX_DURATION_SECONDS ? seconds : null;
}

/** 'HH:MM' (24-hour) → minutes after midnight, or null. */
export function parseClock(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** ms → local 'HH:MM'. */
export function clockOf(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Local time `minutes` after midnight on `day`, as ms since the epoch. */
export function localTimestamp(day: string, minutes: number): number {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d, Math.floor(minutes / 60), minutes % 60).getTime();
}

// ---------- weeks and ranges ----------

/** The Monday of the week `day` is in (weeks run Monday–Sunday). */
export function weekStart(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
  return addDays(day, -((weekday + 6) % 7));
}

/** The seven days of the week starting `start`. */
export const weekDays = (start: string): string[] => Array.from({ length: 7 }, (_, i) => addDays(start, i));

export const RANGE_PRESETS = ['this_week', 'last_week', 'this_month', 'last_month', 'custom'] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number];
export interface DayRange {
  from: string;
  to: string;
}

const monthStart = (day: string) => `${day.slice(0, 7)}-01`;
const monthEnd = (day: string) => addDays(monthStart(addDays(monthStart(day), 32)), -1);

/** The days a preset covers, relative to `today`. 'custom' returns this week (the caller overrides it). */
export function presetRange(preset: RangePreset, today: string): DayRange {
  switch (preset) {
    case 'last_week': {
      const from = addDays(weekStart(today), -7);
      return { from, to: addDays(from, 6) };
    }
    case 'this_month':
      return { from: monthStart(today), to: monthEnd(today) };
    case 'last_month': {
      const prev = addDays(monthStart(today), -1);
      return { from: monthStart(prev), to: prev };
    }
    default: {
      const from = weekStart(today);
      return { from, to: addDays(from, 6) };
    }
  }
}

/** Longest range the Time list loads at once. */
export const MAX_RANGE_DAYS = 400;

export const rangeDays = (r: DayRange): number => daysBetween(r.from, r.to) + 1;

// ---------- grouping and reports ----------

/** Half-open intervals [start, end) overlap when each starts before the other ends. */
export const overlaps = (a: { start: number; end: number }, b: { start: number; end: number }): boolean => a.start < b.end && b.start < a.end;

export interface DayGroup<T> {
  date: string;
  entries: T[];
  seconds: number;
  billableSeconds: number;
}

/** Entries grouped by day, newest day first, with daily totals (running timers count up to `now`). */
export function groupByDay<T extends TimeEntryRow>(entries: T[], now: number): DayGroup<T>[] {
  const map = new Map<string, DayGroup<T>>();
  for (const e of entries) {
    const g = map.get(e.date) ?? { date: e.date, entries: [], seconds: 0, billableSeconds: 0 };
    const s = entrySeconds(e, now);
    g.entries.push(e);
    g.seconds += s;
    if (e.billable) g.billableSeconds += s;
    map.set(e.date, g);
  }
  return [...map.values()].sort((a, b) => b.date.localeCompare(a.date));
}

function addMoney(list: MoneyAmount[], currency: string, amount: number) {
  const m = list.find((x) => x.currency === currency);
  if (m) {
    m.amount += amount;
    m.count++;
  } else list.push({ currency, amount, count: 1 });
}

export interface ReportRow {
  /** 'p:<id>' or 'none'. */
  key: string;
  projectId: number | null;
  name: string;
  color: string | null;
  clientName: string | null;
  /** Seconds per day, Monday first. */
  days: number[];
  seconds: number;
  billableSeconds: number;
  /** Billable amount per currency. */
  amounts: MoneyAmount[];
}

export interface WeeklyReport {
  start: string;
  days: string[];
  rows: ReportRow[];
  dayTotals: number[];
  seconds: number;
  billableSeconds: number;
  amounts: MoneyAmount[];
}

/**
 * Hours per project per day for the week starting `start` (finished entries only). The billable
 * amount of each row is worked out per currency and rate from the exact seconds, then rounded once.
 */
export function weeklyReport(entries: TimeEntryRow[], start: string): WeeklyReport {
  const days = weekDays(start);
  const rows = new Map<string, ReportRow & { exact: Map<string, bigint> }>();
  for (const e of entries) {
    if (e.running) continue;
    const i = days.indexOf(e.date);
    if (i < 0) continue;
    const key = e.projectId != null ? `p:${e.projectId}` : 'none';
    let row = rows.get(key);
    if (!row) {
      row = { key, projectId: e.projectId, name: e.projectName ?? 'No project', color: e.projectColor, clientName: e.clientName, days: days.map(() => 0), seconds: 0, billableSeconds: 0, amounts: [], exact: new Map() };
      rows.set(key, row);
    }
    row.days[i] += e.seconds;
    row.seconds += e.seconds;
    if (e.billable) {
      row.billableSeconds += e.seconds;
      row.exact.set(e.currency, (row.exact.get(e.currency) ?? 0n) + BigInt(e.seconds) * BigInt(e.hourlyRate));
    }
  }
  const list = [...rows.values()]
    .map(({ exact, ...row }) => {
      for (const [currency, total] of [...exact.entries()].sort((a, b) => a[0].localeCompare(b[0]))) row.amounts.push({ currency, amount: Number(roundDiv(total, 3600n)), count: 1 });
      return row;
    })
    .sort((a, b) => (a.projectId == null ? 1 : b.projectId == null ? -1 : a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })));
  const amounts: MoneyAmount[] = [];
  for (const r of list) for (const a of r.amounts) addMoney(amounts, a.currency, a.amount);
  return {
    start,
    days,
    rows: list,
    dayTotals: days.map((_, i) => list.reduce((sum, r) => sum + r.days[i], 0)),
    seconds: list.reduce((a, r) => a + r.seconds, 0),
    billableSeconds: list.reduce((a, r) => a + r.billableSeconds, 0),
    amounts,
  };
}

// ---------- CSV ----------

/**
 * One CSV field. Text that a spreadsheet would run as a formula (starting with = + - @ or a tab)
 * gets a leading apostrophe; anything with a comma, quote, line break or edge spaces is quoted.
 */
export function csvCell(value: string | number | null | undefined): string {
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  let s = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Rows → CSV text with CRLF line endings (what spreadsheets expect). */
export const toCsv = (rows: (string | number | null | undefined)[][]): string => rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';

const moneyCell = (amounts: MoneyAmount[]) => amounts.map((a) => `${minorToInput(a.amount, a.currency)} ${a.currency}`).join('; ');
const dayLabel = (day: string) => {
  const names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  return `${names[(daysBetween(weekStart(day), day) + 7) % 7]} ${formatDay(day)}`;
};

export function reportCsv(report: WeeklyReport): string {
  const header = ['Project', 'Client', ...report.days.map(dayLabel), 'Total hours', 'Billable hours', 'Billable amount'];
  const body = report.rows.map((r) => [r.name, r.clientName ?? '', ...r.days.map((s) => Number(formatHours(s))), Number(formatHours(r.seconds)), Number(formatHours(r.billableSeconds)), moneyCell(r.amounts)]);
  const total = ['Total', '', ...report.dayTotals.map((s) => Number(formatHours(s))), Number(formatHours(report.seconds)), Number(formatHours(report.billableSeconds)), moneyCell(report.amounts)];
  return toCsv([header, ...body, total]);
}

export function entriesCsv(entries: TimeEntryRow[]): string {
  const header = ['Date', 'Start', 'End', 'Hours', 'Project', 'Client', 'Task', 'Description', 'Billable', 'Hourly rate', 'Currency', 'Amount', 'Invoice'];
  const rows = entries
    .filter((e) => !e.running)
    .map((e) => [
      e.date,
      e.startAt != null ? clockOf(e.startAt) : '',
      e.endAt != null ? clockOf(e.endAt) : '',
      hoursOf(e.seconds),
      e.projectName ?? '',
      e.clientName ?? '',
      e.taskTitle ?? '',
      e.description,
      e.billable ? 'Yes' : 'No',
      minorToInput(e.hourlyRate, e.currency),
      e.currency,
      e.billable ? minorToInput(timeAmount(e.seconds, e.hourlyRate), e.currency) : '',
      e.invoiceNumber ?? '',
    ]);
  return toCsv([header, ...rows]);
}

// ---------- rates and invoicing ----------

/**
 * The hourly rate new time gets: the project's own rate, else the company rate when the project
 * bills in the company's currency (a rate in one currency means nothing in another), else 0.
 */
export function defaultRate(project: { hourlyRate: number | null; currency: string } | null, company: { defaultHourlyRate: number; defaultCurrency: string }): number {
  if (project?.hourlyRate != null) return project.hourlyRate;
  return !project || project.currency === company.defaultCurrency ? company.defaultHourlyRate : 0;
}

/** Rounding choices offered when billing time (minutes; 0 = exact). */
export const ROUNDING_MINUTES = [0, 6, 10, 15, 30, 60] as const;

const MAX_DESCRIPTION = 500;
const clip = (s: string) => (s.length > MAX_DESCRIPTION ? `${s.slice(0, MAX_DESCRIPTION - 1)}…` : s);
/** '23 Nov – 25 Nov 2026', '28 Dec 2026 – 2 Jan 2027', or one day. */
function span(first: string, last: string): string {
  if (first === last) return formatDay(first);
  const start = first.slice(0, 4) === last.slice(0, 4) ? formatDay(first).replace(/ \d{4}$/, '') : formatDay(first);
  return `${start} – ${formatDay(last)}`;
}

/** 'Website · Homepage — Hero layout' */
export function entryLabel(e: Pick<TimeEntryRow, 'projectName' | 'taskTitle' | 'description'>): string {
  const where = [e.projectName, e.taskTitle].filter(Boolean).join(' · ');
  return [where, e.description].filter(Boolean).join(' — ') || 'Time';
}

export interface TimeInvoiceOptions {
  groupBy: 'project' | 'entry';
  /** Round each entry up to this many minutes first (0 = exact). */
  roundTo: number;
  taxRate: number;
}

/**
 * Invoice lines for finished time entries: one per entry, or one per project and rate. Quantity is
 * hours with 3 decimals; unit price is the hourly rate. Each entry is rounded before summing.
 */
export function timeInvoiceItems(entries: TimeEntryRow[], opts: TimeInvoiceOptions): { description: string; quantity: number; unitPrice: number; taxRate: number }[] {
  const sorted = [...entries].sort((a, b) => a.date.localeCompare(b.date) || (a.startAt ?? 0) - (b.startAt ?? 0) || a.id - b.id);
  const seconds = (e: TimeEntryRow) => roundUpSeconds(e.seconds, opts.roundTo);
  if (opts.groupBy === 'entry') {
    return sorted.map((e) => ({ description: clip(`${formatDay(e.date)} · ${entryLabel(e)}`), quantity: invoiceQuantity(seconds(e)), unitPrice: e.hourlyRate, taxRate: opts.taxRate }));
  }
  const groups = new Map<string, { name: string; rate: number; seconds: number; count: number; first: string; last: string; projectId: number | null }>();
  for (const e of sorted) {
    const key = `${e.projectId ?? 'none'}:${e.hourlyRate}`;
    const g = groups.get(key) ?? { name: e.projectName ?? 'Time', rate: e.hourlyRate, seconds: 0, count: 0, first: e.date, last: e.date, projectId: e.projectId };
    g.seconds += seconds(e);
    g.count++;
    g.last = e.date;
    groups.set(key, g);
  }
  const rates = new Map<number | null, number>();
  for (const g of groups.values()) rates.set(g.projectId, (rates.get(g.projectId) ?? 0) + 1);
  return [...groups.values()]
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || b.rate - a.rate)
    .map((g) => {
      const rateNote = (rates.get(g.projectId) ?? 0) > 1 ? ` at ${minorToInput(g.rate, sorted[0].currency)}/h` : '';
      const count = `${g.count} ${g.count === 1 ? 'entry' : 'entries'}`;
      return { description: clip(`${g.name}${rateNote} — ${count}, ${span(g.first, g.last)}`), quantity: invoiceQuantity(g.seconds), unitPrice: g.rate, taxRate: opts.taxRate };
    });
}

/** The invoice note for billed time: 'Time tracked 2 Nov – 27 Nov 2026.' */
export function timeInvoiceNote(entries: Pick<TimeEntryRow, 'date'>[]): string {
  if (!entries.length) return '';
  const days = entries.map((e) => e.date).sort();
  return `Time tracked ${span(days[0], days[days.length - 1])}.`;
}
