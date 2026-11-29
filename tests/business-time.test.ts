import { describe, expect, it } from 'vitest';
import { createBusiness } from '../src/business/business';
import { DEFAULT_COMPANY } from '../src/business/company-store';
import {
  csvCell,
  defaultRate,
  entriesCsv,
  formatClock,
  formatDuration,
  formatHours,
  groupByDay,
  hoursOf,
  invoiceQuantity,
  localTimestamp,
  milliHours,
  parseClock,
  parseDuration,
  presetRange,
  reportCsv,
  roundUpSeconds,
  timeAmount,
  timeInvoiceItems,
  toCsv,
  weekStart,
  weeklyReport,
} from '../src/business/time-math';
import type { Company, TimeEntryRow } from '../src/business/types';
import { memoryDb } from './helpers';

const company: Company = { ...DEFAULT_COMPANY, defaultCurrency: 'USD', defaultHourlyRate: 8000 };
const at = (day: string, clock: string) => localTimestamp(day, parseClock(clock)!);

function setup() {
  const { db } = memoryDb();
  const biz = createBusiness(db);
  biz.company.set(company);
  const ada = biz.clients.save({ name: 'Ada', status: 'active' });
  const bob = biz.clients.save({ name: 'Bob' });
  const site = biz.projects.save({ name: 'Website', clientId: ada.id, hourlyRate: 10000, currency: 'USD' });
  const app = biz.projects.save({ name: 'App', clientId: ada.id, currency: 'USD' }); // uses the company rate
  const euro = biz.projects.save({ name: 'Euro work', clientId: ada.id, currency: 'EUR' }); // no rate: company rate is in USD
  const bobs = biz.projects.save({ name: 'Bob site', clientId: bob.id, currency: 'USD', hourlyRate: 5000 });
  const save = (input: Record<string, unknown>) => biz.time.save(input, { company });
  return { db, biz, ada, bob, site, app, euro, bobs, save };
}

const row = (over: Partial<TimeEntryRow>): TimeEntryRow => ({
  id: 1,
  projectId: 1,
  taskId: null,
  description: '',
  date: '2026-11-23',
  startAt: null,
  endAt: null,
  seconds: 3600,
  running: false,
  billable: true,
  hourlyRate: 10000,
  currency: 'USD',
  invoiceId: null,
  createdAt: 0,
  updatedAt: 0,
  projectName: 'Website',
  projectColor: '#6366f1',
  clientId: 1,
  clientName: 'Ada',
  taskTitle: null,
  invoiceNumber: null,
  ...over,
});

describe('time maths', () => {
  it('turns seconds into hours with 3 decimals and money in minor units', () => {
    expect(milliHours(5400)).toBe(1500);
    expect(hoursOf(5400)).toBe(1.5);
    expect(hoursOf(100)).toBe(0.028); // 0.02777… rounds half up
    expect(hoursOf(1)).toBe(0);
    expect(invoiceQuantity(1)).toBe(0.001); // an invoice line must have a quantity above 0
    expect(invoiceQuantity(7322)).toBe(2.034);
    expect(timeAmount(5400, 10000)).toBe(15000);
    expect(timeAmount(1, 3333)).toBe(1); // 0.925… → 1
    expect(timeAmount(3600 * 1000, 1_000_000_00)).toBe(100_000_000_000); // big values stay exact
  });

  it('rounds durations up to an increment', () => {
    expect(roundUpSeconds(61 * 60, 15)).toBe(75 * 60);
    expect(roundUpSeconds(60 * 60, 15)).toBe(60 * 60);
    expect(roundUpSeconds(1, 6)).toBe(6 * 60);
    expect(roundUpSeconds(1234, 0)).toBe(1234);
  });

  it('formats and parses durations and clock times', () => {
    expect(formatDuration(3900)).toBe('1:05');
    expect(formatDuration(59)).toBe('0:00');
    expect(formatClock(3905)).toBe('1:05:05');
    expect(formatClock(-4)).toBe('0:00:00');
    expect(formatHours(5400)).toBe('1.50');
    expect(formatHours(100)).toBe('0.03');
    for (const [input, seconds] of [
      ['1:30', 5400],
      ['0:45', 2700],
      ['1.5', 5400],
      ['1,5', 5400],
      ['1.5h', 5400],
      ['2 hours', 7200],
      ['90m', 5400],
      ['90 min', 5400],
      ['1h 30m', 5400],
      ['1h30m', 5400],
      ['24', 86400],
    ] as const) {
      expect(parseDuration(input), input).toBe(seconds);
    }
    for (const bad of ['', '0', '0:00', '-1', '25', '1:75', 'abc', '1.5.5', '24:01', '1h -5m']) expect(parseDuration(bad), bad).toBeNull();
    expect(parseClock('09:30')).toBe(570);
    expect(parseClock('9:05')).toBe(545);
    expect(parseClock('23:59')).toBe(1439);
    for (const bad of ['24:00', '12:60', '9', 'noon', 930, null]) expect(parseClock(bad)).toBeNull();
  });

  it('finds week boundaries (Monday to Sunday) and range presets', () => {
    expect(weekStart('2026-11-27')).toBe('2026-11-23'); // Friday
    expect(weekStart('2026-11-23')).toBe('2026-11-23'); // Monday
    expect(weekStart('2026-11-29')).toBe('2026-11-23'); // Sunday belongs to the week before
    expect(weekStart('2026-11-30')).toBe('2026-11-30');
    expect(weekStart('2027-01-01')).toBe('2026-12-28'); // across a year
    expect(weekStart('2026-03-31')).toBe('2026-03-30'); // across DST
    expect(presetRange('this_week', '2026-11-27')).toEqual({ from: '2026-11-23', to: '2026-11-29' });
    expect(presetRange('last_week', '2026-11-27')).toEqual({ from: '2026-11-16', to: '2026-11-22' });
    expect(presetRange('this_month', '2028-02-10')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(presetRange('this_month', '2026-12-31')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(presetRange('last_month', '2027-01-15')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
  });

  it('picks a default hourly rate', () => {
    expect(defaultRate({ hourlyRate: 12000, currency: 'EUR' }, company)).toBe(12000);
    expect(defaultRate({ hourlyRate: null, currency: 'USD' }, company)).toBe(8000);
    expect(defaultRate({ hourlyRate: null, currency: 'EUR' }, company)).toBe(0); // a USD rate means nothing in EUR
    expect(defaultRate(null, company)).toBe(8000);
  });

  it('groups by day and builds the weekly report with billable amounts', () => {
    const entries = [
      row({ id: 1, date: '2026-11-23', seconds: 3600 }),
      row({ id: 2, date: '2026-11-23', seconds: 1800, billable: false }),
      row({ id: 3, date: '2026-11-25', seconds: 5400, hourlyRate: 12000 }),
      row({ id: 4, date: '2026-11-25', seconds: 600, projectId: null, projectName: null, projectColor: null, clientId: null, clientName: null }),
      row({ id: 5, date: '2026-11-29', seconds: 1000, projectId: 2, projectName: 'App', hourlyRate: 3333 }),
      row({ id: 6, date: '2026-11-30', seconds: 9999 }), // next week
      row({ id: 7, date: '2026-11-27', running: true, startAt: 0, seconds: 0 }),
    ];
    const days = groupByDay(entries.slice(0, 5), 0);
    expect(days.map((d) => [d.date, d.seconds, d.billableSeconds])).toEqual([
      ['2026-11-29', 1000, 1000],
      ['2026-11-25', 6000, 6000],
      ['2026-11-23', 5400, 3600],
    ]);

    const r = weeklyReport(entries, '2026-11-23');
    expect(r.days).toHaveLength(7);
    expect(r.rows.map((x) => x.name)).toEqual(['App', 'Website', 'No project']);
    const site = r.rows[1];
    expect(site.days).toEqual([5400, 0, 5400, 0, 0, 0, 0]);
    expect(site.seconds).toBe(10800);
    expect(site.billableSeconds).toBe(9000);
    expect(site.amounts).toEqual([{ currency: 'USD', amount: 10000 + 18000, count: 1 }]);
    expect(r.rows[0].amounts[0].amount).toBe(926); // 1000 s × 33.33/h = 9.258… → 9.26, rounded once
    expect(r.dayTotals).toEqual([5400, 0, 6000, 0, 0, 0, 1000]);
    expect(r.seconds).toBe(12400);
    expect(r.amounts).toEqual([{ currency: 'USD', amount: 28000 + 926 + 1667, count: 3 }]);
  });
});

describe('CSV export', () => {
  it('quotes and neutralises cells', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('two\nlines')).toBe('"two\nlines"');
    expect(csvCell(' padded')).toBe('" padded"');
    expect(csvCell('=HYPERLINK("http://evil","x")')).toBe('"\'=HYPERLINK(""http://evil"",""x"")"');
    expect(csvCell('+1')).toBe("'+1");
    expect(csvCell('-2')).toBe("'-2");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvCell(-2)).toBe('-2'); // real numbers are left alone
    expect(csvCell(1.5)).toBe('1.5');
    expect(csvCell(null)).toBe('');
    expect(toCsv([['a', 1], ['b,c', 2]])).toBe('a,1\r\n"b,c",2\r\n');
  });

  it('exports entries and the weekly report', () => {
    const entries = [row({ id: 1, description: '=cmd|"/c calc"!A1, done', seconds: 5400, startAt: at('2026-11-23', '09:00'), endAt: at('2026-11-23', '10:30') }), row({ id: 2, billable: false, projectId: 2, projectName: 'A "quoted", name' })];
    const csv = entriesCsv(entries).split('\r\n');
    expect(csv[0]).toBe('Date,Start,End,Hours,Project,Client,Task,Description,Billable,Hourly rate,Currency,Amount,Invoice');
    expect(csv[1]).toBe(`2026-11-23,09:00,10:30,1.5,Website,Ada,,"'=cmd|""/c calc""!A1, done",Yes,100.00,USD,150.00,`);
    expect(csv[2]).toContain('"A ""quoted"", name"');
    expect(csv[2]).toContain(',No,100.00,USD,,');

    const report = reportCsv(weeklyReport(entries, '2026-11-23')).split('\r\n');
    expect(report[0]).toBe('Project,Client,Mon 23 Nov 2026,Tue 24 Nov 2026,Wed 25 Nov 2026,Thu 26 Nov 2026,Fri 27 Nov 2026,Sat 28 Nov 2026,Sun 29 Nov 2026,Total hours,Billable hours,Billable amount');
    expect(report[1]).toBe('"A ""quoted"", name",Ada,1,0,0,0,0,0,0,1,0,');
    expect(report[2]).toBe('Website,Ada,1.5,0,0,0,0,0,0,1.5,1.5,150.00 USD');
    expect(report[3]).toBe('Total,,2.5,0,0,0,0,0,0,2.5,1.5,150.00 USD');
  });
});

describe('time entries', () => {
  it('records manual entries with times or a duration, and default rates', () => {
    const { biz, site, app, euro, save } = setup();
    const timed = save({ date: '2026-11-23', startTime: '09:00', endTime: '10:30', projectId: site.id, description: 'Hero' });
    expect(timed).toMatchObject({ date: '2026-11-23', seconds: 5400, startAt: at('2026-11-23', '09:00'), endAt: at('2026-11-23', '10:30'), billable: true, hourlyRate: 10000, currency: 'USD', projectName: 'Website', clientName: 'Ada', running: false, invoiceId: null });
    expect(save({ date: '2026-11-23', seconds: 1800, projectId: app.id })).toMatchObject({ hourlyRate: 8000, startAt: null, endAt: null });
    expect(save({ date: '2026-11-23', seconds: 1800, projectId: euro.id })).toMatchObject({ hourlyRate: 0, currency: 'EUR' });
    expect(save({ date: '2026-11-23', seconds: 1800, hourlyRate: 1234, billable: false })).toMatchObject({ hourlyRate: 1234, billable: false, currency: 'USD', projectId: null });
    // Past midnight: an end time before the start ends the next day.
    const late = save({ date: '2026-11-24', startTime: '23:00', endTime: '01:15' });
    expect(late).toMatchObject({ date: '2026-11-24', seconds: 8100, endAt: at('2026-11-25', '01:15') });

    // Updating without timing fields keeps the timing.
    const edited = save({ id: timed.id, description: 'Hero section', projectId: site.id, hourlyRate: 9000 });
    expect(edited).toMatchObject({ description: 'Hero section', seconds: 5400, startAt: timed.startAt, hourlyRate: 9000 });
    expect(biz.time.list({ from: '2026-11-23', to: '2026-11-29' })).toHaveLength(5);
    expect(biz.projects.get(site.id)).toMatchObject({ trackedSeconds: 5400, unbilledSeconds: 5400 });
  });

  it('rejects invalid, negative, zero and overlapping entries', () => {
    const { save, site, bobs, biz } = setup();
    save({ date: '2026-11-23', startTime: '09:00', endTime: '10:00' });
    expect(() => save({ date: '2026-11-23', startTime: '09:30', endTime: '11:00' })).toThrow(/overlaps "another entry" \(09:00–10:00 on 23 Nov 2026\)/);
    expect(() => save({ date: '2026-11-23', startTime: '08:00', endTime: '12:00' })).toThrow(/overlaps/);
    expect(() => save({ date: '2026-11-22', startTime: '23:30', endTime: '09:15' })).toThrow(/overlaps/); // overnight into it
    save({ date: '2026-11-23', startTime: '10:00', endTime: '11:00' }); // touching is fine
    save({ date: '2026-11-23', seconds: 3600 }); // a plain duration never overlaps
    expect(() => save({ date: '2026-11-23', startTime: '10:00', endTime: '10:00' })).toThrow(/same as the start/);
    expect(() => save({ date: '2026-11-23', seconds: -60 })).toThrow(/Duration/);
    expect(() => save({ date: '2026-11-23', seconds: 0 })).toThrow(/Duration/);
    expect(() => save({ date: '2026-11-23', seconds: 86401 })).toThrow(/Duration/);
    expect(() => save({ date: '2026-11-23', seconds: 1.5 })).toThrow(/decimal/);
    expect(() => save({ date: '2026-11-23' })).toThrow(/how long/);
    expect(() => save({ date: '2026-11-23', startTime: '25:00', endTime: '26:00' })).toThrow(/Start time/);
    expect(() => save({ date: '2026-11-23', startTime: '09:00' })).toThrow(/End time/);
    expect(() => save({ date: '2026-02-30', seconds: 60 })).toThrow(/valid date/);
    expect(() => save({ date: '2026-11-23', seconds: 60, hourlyRate: -1 })).toThrow(/Hourly rate/);
    expect(() => save({ date: '2026-11-23', seconds: 60, hourlyRate: 10.5 })).toThrow(/Hourly rate/);
    expect(() => save({ date: '2026-11-23', seconds: 60, projectId: 999 })).toThrow(/project no longer exists/);
    expect(() => save({ date: '2026-11-23', seconds: 60, description: 'x'.repeat(501) })).toThrow(/too long/);
    const task = biz.tasks.save({ title: 'Design', projectId: site.id });
    expect(() => save({ date: '2026-11-23', seconds: 60, taskId: task.id, projectId: bobs.id })).toThrow(/different project/);
    expect(save({ date: '2026-11-23', seconds: 60, taskId: task.id })).toMatchObject({ projectId: site.id, taskTitle: 'Design' }); // the task's project is used
    expect(() => biz.time.list({ from: '2026-11-30', to: '2026-11-01' })).toThrow(/before its start/);
    expect(() => biz.time.list({ from: '2020-01-01', to: '2026-11-01' })).toThrow(/at most/);
  });

  it('runs one timer at a time, survives a restart and stops into an entry', () => {
    const { db, biz, site } = setup();
    const t0 = at('2026-11-27', '09:00');
    const timer = biz.time.start({ projectId: site.id, description: 'Build' }, { company, now: t0 });
    expect(timer).toMatchObject({ running: true, startAt: t0, endAt: null, seconds: 0, date: '2026-11-27', hourlyRate: 10000 });
    expect(() => biz.time.start({}, { company, now: t0 + 1000 })).toThrow(/already running/);

    // A restart: a new set of stores over the same database still sees the timer and its start.
    const after = createBusiness(db);
    expect(after.time.running()).toMatchObject({ id: timer.id, startAt: t0 });
    expect(after.overview('2026-11-27').timer?.id).toBe(timer.id);

    // Manual time can't overlap the running timer (it runs "until stopped").
    expect(() => after.time.save({ date: '2026-11-27', startTime: '10:00', endTime: '11:00' }, { company })).toThrow(/running timer \(09:00–now/);
    after.time.save({ date: '2026-11-27', startTime: '07:00', endTime: '09:00' }, { company });

    // Editing the timer: description, and an earlier start (not in the future, not overlapping).
    // 08:30 would overlap the 07:00–09:00 entry, so it's refused and nothing changes.
    expect(() => after.time.updateRunning({ projectId: site.id, startTime: '08:30', startDate: '2026-11-27' }, { company, now: t0 + 60_000 })).toThrow(/overlaps/);
    expect(after.time.running()?.startAt).toBe(t0);
    expect(() => after.time.updateRunning({ startTime: '23:00', startDate: '2026-11-27' }, { company, now: t0 })).toThrow(/future/);
    const moved = after.time.updateRunning({ projectId: site.id, description: 'Build API', startTime: '09:15', startDate: '2026-11-27' }, { company, now: at('2026-11-27', '09:20') });
    expect(moved).toMatchObject({ description: 'Build API', startAt: at('2026-11-27', '09:15') });

    const stopped = after.time.stop({ now: at('2026-11-27', '10:45') + 30_400 });
    expect(stopped).toMatchObject({ running: false, seconds: 90 * 60 + 30, endAt: at('2026-11-27', '10:45') + 30_400 });
    expect(after.time.running()).toBeNull();
    expect(() => after.time.stop()).toThrow(/No timer/);
    expect(() => after.time.discard()).toThrow(/No timer/);

    // A timer can't start while a timed entry ends in the future.
    after.time.save({ date: '2026-11-27', startTime: '15:00', endTime: '16:00' }, { company });
    expect(() => after.time.start({}, { company, now: at('2026-11-27', '15:30') })).toThrow(/overlaps/);
    const second = after.time.start({}, { company, now: at('2026-11-27', '16:00') });
    expect(() => after.time.save({ id: second.id, date: '2026-11-27', seconds: 60 }, { company })).toThrow(/still running/);
    after.time.discard();
    expect(after.time.running()).toBeNull();
  });

  it('refuses to stop a timer left running for over a week', () => {
    const { biz } = setup();
    const t0 = Date.UTC(2026, 10, 1);
    biz.time.start({}, { company, now: t0 });
    expect(() => biz.time.stop({ now: t0 + 8 * 86_400_000 })).toThrow(/more than 7 days/);
    biz.time.discard();
  });
});

describe('hours → invoice', () => {
  it('bills one line per project and rate, marks entries billed and unlinks when the invoice is deleted', () => {
    const { biz, ada, site, app, save } = setup();
    const a = save({ date: '2026-11-23', startTime: '09:00', endTime: '10:30', projectId: site.id }); // 1.5 h @ 100
    const b = save({ date: '2026-11-24', seconds: 2700, projectId: site.id }); // 0.75 h @ 100
    const c = save({ date: '2026-11-24', seconds: 4000, projectId: site.id, hourlyRate: 15000 }); // 1.111 h @ 150
    const d = save({ date: '2026-11-25', seconds: 1800, projectId: app.id }); // 0.5 h @ 80
    const free = save({ date: '2026-11-25', seconds: 1800, projectId: app.id, billable: false });

    const inv = biz.timeToInvoice({ clientId: ada.id, entryIds: [a.id, b.id, c.id, d.id], groupBy: 'project' }, { on: '2026-11-27' });
    expect(inv).toMatchObject({ status: 'draft', clientId: ada.id, projectId: null, currency: 'USD', issueDate: '2026-11-27', dueDate: '2026-12-11', timeEntryCount: 4, notes: 'Time tracked 23 Nov – 25 Nov 2026.' });
    expect(inv.items).toEqual([
      { description: 'App — 1 entry, 25 Nov 2026', quantity: 0.5, unitPrice: 8000, taxRate: 0 },
      { description: 'Website at 150.00/h — 1 entry, 24 Nov 2026', quantity: 1.111, unitPrice: 15000, taxRate: 0 },
      { description: 'Website at 100.00/h — 2 entries, 23 Nov – 24 Nov 2026', quantity: 2.25, unitPrice: 10000, taxRate: 0 },
    ]);
    expect(inv.total).toBe(4000 + 16665 + 22500);
    for (const e of [a, b, c, d]) expect(biz.time.get(e.id)).toMatchObject({ invoiceId: inv.id, invoiceNumber: inv.number });
    expect(biz.time.get(free.id)?.invoiceId).toBeNull();
    expect(biz.time.forInvoice(inv.id)).toHaveLength(4);
    expect(biz.time.unbilled().map((e) => e.id)).toEqual([]);

    // Billed time is locked, and can't be billed twice.
    expect(() => save({ id: a.id, description: 'x', projectId: site.id })).toThrow(/billed on INV-0001/);
    expect(() => biz.time.remove(a.id)).toThrow(/billed/);
    expect(() => biz.timeToInvoice({ clientId: ada.id, entryIds: [a.id] })).toThrow(/already billed on INV-0001/);

    // Unbilling one entry by hand, then deleting the invoice frees the rest.
    expect(biz.time.unbill(d.id).invoiceId).toBeNull();
    expect(() => biz.time.unbill(d.id)).toThrow(/isn't billed/);
    biz.invoices.remove(inv.id);
    for (const e of [a, b, c, d]) expect(biz.time.get(e.id)?.invoiceId).toBeNull();
    expect(biz.time.unbilled()).toHaveLength(4);
  });

  it('bills one line per entry, with rounding and tax, and sets the project when there is only one', () => {
    const { biz, ada, site, save } = setup();
    const task = biz.tasks.save({ title: 'Design', projectId: site.id });
    const a = save({ date: '2026-11-24', seconds: 61 * 60, projectId: site.id, taskId: task.id, description: 'Hero' });
    const b = save({ date: '2026-11-23', seconds: 600, projectId: site.id });
    const inv = biz.timeToInvoice({ clientId: ada.id, entryIds: [a.id, b.id], groupBy: 'entry', roundTo: 15, taxRate: 20 }, { on: '2026-11-27' });
    expect(inv.projectId).toBe(site.id);
    expect(inv.items).toEqual([
      { description: '23 Nov 2026 · Website', quantity: 0.25, unitPrice: 10000, taxRate: 20 },
      { description: '24 Nov 2026 · Website · Design — Hero', quantity: 1.25, unitPrice: 10000, taxRate: 20 },
    ]);
    expect(inv).toMatchObject({ subtotal: 15000, tax: 3000, total: 18000 });
  });

  it('rejects time it cannot bill, and leaves everything unchanged', () => {
    const { biz, ada, bob, site, euro, bobs, save } = setup();
    const a = save({ date: '2026-11-23', seconds: 3600, projectId: site.id });
    const eur = save({ date: '2026-11-23', seconds: 3600, projectId: euro.id, hourlyRate: 9000 });
    const bobTime = save({ date: '2026-11-23', seconds: 3600, projectId: bobs.id });
    const free = save({ date: '2026-11-23', seconds: 3600, projectId: site.id, billable: false });
    const loose = save({ date: '2026-11-23', seconds: 3600 });
    const bill = (ids: number[], over: Record<string, unknown> = {}) => () => biz.timeToInvoice({ clientId: ada.id, entryIds: ids, ...over });
    expect(bill([])).toThrow(/Select the time/);
    expect(bill([a.id, eur.id])).toThrow(/different currencies \(USD, EUR\)/);
    expect(bill([bobTime.id])).toThrow(/project of Ada/);
    expect(bill([loose.id])).toThrow(/project of Ada/);
    expect(bill([free.id])).toThrow(/billable/);
    expect(bill([999])).toThrow(/no longer exists/);
    expect(bill([a.id], { groupBy: 'day' })).toThrow(/Grouping/);
    expect(bill([a.id], { roundTo: 7 })).toThrow(/rounding/);
    expect(bill([a.id], { taxRate: 101 })).toThrow(/Tax/);
    expect(() => biz.timeToInvoice({ clientId: 999, entryIds: [a.id] })).toThrow(/client no longer exists/);
    const timer = biz.time.start({ projectId: site.id }, { company, now: Date.now() });
    expect(bill([timer.id])).toThrow(/Stop the running timer/);
    biz.time.discard();
    expect(biz.invoices.list()).toEqual([]);
    expect(biz.time.unbilled().filter((e) => e.invoiceId != null)).toEqual([]);
    expect(biz.timeToInvoice({ clientId: bob.id, entryIds: [bobTime.id] }).total).toBe(5000);
  });

  it('keeps an invoice-line count within the invoice limit', () => {
    const { biz, ada, site, save } = setup();
    const ids = Array.from({ length: 101 }, (_, i) => save({ date: '2026-11-23', seconds: 60 + i, projectId: site.id }).id);
    expect(() => biz.timeToInvoice({ clientId: ada.id, entryIds: ids, groupBy: 'entry' })).toThrow(/at most 100 lines/);
    expect(biz.timeToInvoice({ clientId: ada.id, entryIds: ids, groupBy: 'project' }).items).toHaveLength(1);
  });

  it('previews the same lines the invoice gets', () => {
    const items = timeInvoiceItems([row({ id: 1, seconds: 1 }), row({ id: 2, description: 'x'.repeat(600), date: '2026-11-24' })], { groupBy: 'entry', roundTo: 0, taxRate: 0 });
    expect(items[0].quantity).toBe(0.001);
    expect(items[1].description.length).toBe(500);
    expect(items[1].description.endsWith('…')).toBe(true);
  });
});

describe('time in the overview', () => {
  it('reports the running timer, hours this week and unbilled money', () => {
    const { biz, site, save } = setup();
    save({ date: '2026-11-23', seconds: 3600, projectId: site.id });
    save({ date: '2026-11-29', seconds: 1800, projectId: site.id, billable: false });
    save({ date: '2026-11-16', seconds: 7200, projectId: site.id }); // last week, still unbilled
    const o = biz.overview('2026-11-27');
    expect(o.isNew).toBe(false);
    expect(o.timer).toBeNull();
    expect(o.time).toEqual({ weekSeconds: 5400, unbilledSeconds: 10800, unbilled: [{ currency: 'USD', amount: 30000, count: 2 }] });
  });
});
