import { Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { browser } from '../bridge';
import { EmptyState, ErrorNote, Spinner, useAsync } from '../components';
import { addDays, daysBetween, formatDay, isDay, today as todayDay } from '../../business/dates';
import { formatMoney } from '../../business/money';
import { sumByCurrency } from '../../business/overview';
import {
  clockOf,
  entriesCsv,
  formatDuration,
  groupByDay,
  MAX_RANGE_DAYS,
  presetRange,
  rangeDays,
  reportCsv,
  timeAmount,
  weekStart,
  weeklyReport,
  type DayRange,
  type RangePreset,
} from '../../business/time-math';
import type { TimeEntryRow } from '../../business/types';
import { api } from './api';
import { BillTimeModal } from './BillTimeModal';
import { LoadError } from './ClientsTab';
import { TimeEntryEditor } from './TimeEntryEditor';
import { TimerCard } from './TimerCard';
import { ColorDot, moneyList, Segmented, useAction, useBiz } from './shared';

type View = 'entries' | 'report';
type BillFilter = 'all' | 'unbilled' | 'billed' | 'nonbillable';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const weekdayOf = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
};
const dayTitle = (day: string, today: string) => {
  const diff = daysBetween(today, day);
  return diff === 0 ? 'Today' : diff === -1 ? 'Yesterday' : weekdayOf(day);
};

/** Saves text as a file through the browser's normal download flow. */
function downloadCsv(fileName: string, csv: string) {
  const a = document.createElement('a');
  // A byte-order mark so spreadsheet apps read the file as UTF-8.
  a.href = URL.createObjectURL(new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8' }));
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  browser().toast(`Downloading ${fileName}`);
}

const amountOf = (entries: TimeEntryRow[]) => sumByCurrency(entries.map((e) => ({ currency: e.currency, amount: timeAmount(e.seconds, e.hourlyRate) })));

export function TimeTab() {
  const biz = useBiz();
  const today = todayDay();
  const [view, setView] = useState<View>('entries');
  const [preset, setPreset] = useState<RangePreset>('this_week');
  const [custom, setCustom] = useState<DayRange>(() => presetRange('this_month', today));
  const [week, setWeek] = useState(() => weekStart(today));
  const [projectFilter, setProjectFilter] = useState('all'); // 'all' | 'none' | project id
  const [billFilter, setBillFilter] = useState<BillFilter>('all');
  const [editing, setEditing] = useState<TimeEntryRow | 'new' | null>(null);
  const [billing, setBilling] = useState(false);
  const act = useAction();

  const customError =
    !isDay(custom.from) || !isDay(custom.to) ? 'Pick a start and an end date.' : custom.to < custom.from ? 'The end date is before the start date.' : rangeDays(custom) > MAX_RANGE_DAYS ? `Pick at most ${MAX_RANGE_DAYS} days.` : null;
  const range: DayRange | null = view === 'report' ? { from: week, to: addDays(week, 6) } : preset === 'custom' ? (customError ? null : custom) : presetRange(preset, today);
  const entries = useAsync(() => (range ? api.listTime(range) : Promise.resolve([] as TimeEntryRow[])), [range?.from, range?.to, biz.version]);
  const projects = useAsync(() => api.listProjects(), [biz.version]);
  const tasks = useAsync(() => api.listTasks(), [biz.version]);

  // The running timer is shown in the timer card, not in the list.
  const shown = useMemo(
    () =>
      (entries.data ?? []).filter(
        (e) =>
          !e.running &&
          (projectFilter === 'all' || (projectFilter === 'none' ? e.projectId == null : String(e.projectId) === projectFilter)) &&
          (billFilter === 'all' ||
            (billFilter === 'unbilled' && e.billable && e.invoiceId == null) ||
            (billFilter === 'billed' && e.invoiceId != null) ||
            (billFilter === 'nonbillable' && !e.billable)),
      ),
    [entries.data, projectFilter, billFilter],
  );
  const groups = useMemo(() => groupByDay(shown, Date.now()), [shown]);
  const report = useMemo(() => weeklyReport(shown, week), [shown, week]);

  const continueEntry = async (e: TimeEntryRow) => {
    const res = await act.run(`continue:${e.id}`, () => api.startTimer({ projectId: e.projectId, taskId: e.taskId, description: e.description, billable: e.billable }));
    if (res.ok) {
      biz.setTimer(res.value);
      browser().toast('Timer started');
    }
  };

  const exportCsv = () => {
    if (view === 'report') downloadCsv(`time-report-week-of-${week}.csv`, reportCsv(report));
    else if (range) downloadCsv(`time-${range.from}-to-${range.to}.csv`, entriesCsv([...shown].reverse()));
  };

  const setupLoading = !projects.data || !tasks.data;
  const setupError = projects.error || tasks.error;
  const total = shown.reduce((a, e) => a + e.seconds, 0);
  const billable = shown.filter((e) => e.billable);
  const unbilled = billable.filter((e) => e.invoiceId == null);
  const hasFilters = projectFilter !== 'all' || billFilter !== 'all';
  const rangeLabel = range ? (range.from === range.to ? formatDay(range.from) : `${formatDay(range.from)} – ${formatDay(range.to)}`) : '';

  return (
    <div className="wk-stack">
      {setupLoading ? (
        setupError ? (
          <LoadError error={setupError} retry={() => (projects.reload(), tasks.reload())} />
        ) : (
          <Spinner label="Loading projects…" />
        )
      ) : (
        <TimerCard projects={projects.data!} tasks={tasks.data!} />
      )}

      <div className="wk-row">
        <Segmented
          label="View"
          value={view}
          onChange={setView}
          options={[
            { id: 'entries', label: 'Entries' },
            { id: 'report', label: 'Weekly report' },
          ]}
        />
        {view === 'entries' ? (
          <Segmented
            label="Date range"
            value={preset}
            onChange={setPreset}
            options={[
              { id: 'this_week', label: 'This week' },
              { id: 'last_week', label: 'Last week' },
              { id: 'this_month', label: 'This month' },
              { id: 'last_month', label: 'Last month' },
              { id: 'custom', label: 'Custom' },
            ]}
          />
        ) : (
          <div className="wk-row biz-week-nav">
            <button className="wk-btn small" onClick={() => setWeek(addDays(week, -7))} aria-label="Previous week">
              ‹
            </button>
            <strong className="wk-small">
              {formatDay(week)} – {formatDay(addDays(week, 6))}
            </strong>
            <button className="wk-btn small" onClick={() => setWeek(addDays(week, 7))} aria-label="Next week">
              ›
            </button>
            {week !== weekStart(today) && (
              <button className="wk-btn small ghost" onClick={() => setWeek(weekStart(today))}>
                This week
              </button>
            )}
          </div>
        )}
        <span className="wk-spacer" />
        <button className="wk-btn" onClick={() => setBilling(true)}>
          Bill time…
        </button>
        <button className="wk-btn primary" onClick={() => setEditing('new')} disabled={setupLoading}>
          <Plus size={14} />
          Add time
        </button>
      </div>

      <div className="wk-row">
        {view === 'entries' && preset === 'custom' && (
          <>
            <input className="wk-input biz-auto" type="date" value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} aria-label="From" />
            <span className="wk-muted">to</span>
            <input className="wk-input biz-auto" type="date" value={custom.to} min={custom.from} onChange={(e) => setCustom({ ...custom, to: e.target.value })} aria-label="To" />
          </>
        )}
        <select className="wk-select biz-auto" value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)} aria-label="Filter by project">
          <option value="all">All projects</option>
          <option value="none">No project</option>
          {(projects.data ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <select className="wk-select biz-auto" value={billFilter} onChange={(e) => setBillFilter(e.target.value as BillFilter)} aria-label="Filter by billing">
          <option value="all">Billable and non-billable</option>
          <option value="unbilled">Billable, not invoiced</option>
          <option value="billed">Invoiced</option>
          <option value="nonbillable">Non-billable</option>
        </select>
        {hasFilters && (
          <button
            className="wk-btn small ghost"
            onClick={() => {
              setProjectFilter('all');
              setBillFilter('all');
            }}
          >
            Clear filters
          </button>
        )}
        <span className="wk-spacer" />
        <button className="wk-btn small" onClick={exportCsv} disabled={!shown.length} title={view === 'report' ? 'Hours per project per day, as a spreadsheet' : 'Every entry shown, as a spreadsheet'}>
          Export CSV
        </button>
      </div>
      {customError && view === 'entries' && preset === 'custom' && <p className="wk-error">{customError}</p>}
      <ErrorNote error={act.error} />

      {entries.data && shown.length > 0 && (
        <div className="wk-grid four">
          <div className="wk-stat">
            <span>Total</span>
            <strong>{formatDuration(total)}</strong>
            <small className="wk-muted">{rangeLabel}</small>
          </div>
          <div className="wk-stat">
            <span>Billable</span>
            <strong>{formatDuration(billable.reduce((a, e) => a + e.seconds, 0))}</strong>
            <small className="wk-muted">{total ? Math.round((billable.reduce((a, e) => a + e.seconds, 0) / total) * 100) : 0}% of tracked time</small>
          </div>
          <div className="wk-stat">
            <span>Not invoiced yet</span>
            <strong className="biz-money-stat">{moneyList(amountOf(unbilled))}</strong>
            <small className="wk-muted">{formatDuration(unbilled.reduce((a, e) => a + e.seconds, 0))} billable</small>
          </div>
          <div className="wk-stat">
            <span>Invoiced</span>
            <strong className="biz-money-stat">{moneyList(amountOf(billable.filter((e) => e.invoiceId != null)))}</strong>
            <small className="wk-muted">{formatDuration(billable.filter((e) => e.invoiceId != null).reduce((a, e) => a + e.seconds, 0))} billed</small>
          </div>
        </div>
      )}

      {!entries.data ? (
        entries.loading ? (
          <Spinner label="Loading time…" />
        ) : (
          <LoadError error={entries.error} retry={entries.reload} />
        )
      ) : shown.length === 0 ? (
        (entries.data ?? []).some((e) => !e.running) ? (
          <EmptyState
            title="No matching time"
            text="No entries match these filters."
            action={
              <button
                className="wk-btn small"
                onClick={() => {
                  setProjectFilter('all');
                  setBillFilter('all');
                }}
              >
                Clear filters
              </button>
            }
          />
        ) : (
          <EmptyState
            title={view === 'report' ? 'No time this week' : 'No time in this period'}
            text="Start the timer when you begin work, or add time by hand with a duration or start and end times. Billable time on a client's project can be turned into an invoice."
            action={
              <button className="wk-btn primary" onClick={() => setEditing('new')} disabled={setupLoading}>
                Add time
              </button>
            }
          />
        )
      ) : view === 'entries' ? (
        groups.map((g) => (
          <section key={g.date} className="wk-card biz-table-card biz-day">
            <header className="biz-day-head">
              <strong>{dayTitle(g.date, today)}</strong>
              <span className="wk-muted wk-small">{formatDay(g.date)}</span>
              <span className="wk-spacer" />
              {g.billableSeconds !== g.seconds && <span className="wk-muted wk-small">{formatDuration(g.billableSeconds)} billable ·</span>}
              <strong className="biz-day-total">{formatDuration(g.seconds)}</strong>
            </header>
            <table className="wk-table biz-time-table">
              <tbody>
                {g.entries.map((e) => (
                  <tr key={e.id} className="clickable" onClick={() => setEditing(e)}>
                    <td>
                      <div className="biz-chip">
                        <ColorDot color={e.projectColor} />
                        <strong>{e.projectName ?? 'No project'}</strong>
                        {e.taskTitle && <span className="wk-muted">· {e.taskTitle}</span>}
                      </div>
                      <div className={`wk-small biz-time-desc ${e.description ? '' : 'wk-muted'}`}>{e.description || 'No description'}</div>
                    </td>
                    <td className="wk-small wk-muted biz-nw">{e.startAt != null && e.endAt != null ? `${clockOf(e.startAt)} – ${clockOf(e.endAt)}` : 'Duration'}</td>
                    <td>
                      {e.invoiceId != null ? (
                        <span className="wk-badge green" title={`Billed on ${e.invoiceNumber}`}>
                          Billed · {e.invoiceNumber}
                        </span>
                      ) : e.billable ? (
                        <span className="wk-badge blue">Unbilled</span>
                      ) : (
                        <span className="wk-badge">Non-billable</span>
                      )}
                    </td>
                    <td className="num wk-small">
                      {e.billable ? (
                        <>
                          {formatMoney(timeAmount(e.seconds, e.hourlyRate), e.currency)}
                          <div className="wk-muted">{formatMoney(e.hourlyRate, e.currency)}/h</div>
                        </>
                      ) : (
                        <span className="wk-muted">—</span>
                      )}
                    </td>
                    <td className="num">
                      <strong>{formatDuration(e.seconds)}</strong>
                    </td>
                    <td className="num biz-w-act">
                      <button
                        className="wk-btn small ghost"
                        disabled={!!biz.timer || !!act.busy}
                        title={biz.timer ? 'Stop the running timer first' : 'Start a timer for the same work'}
                        aria-label="Continue: start a timer for the same work"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          continueEntry(e);
                        }}
                      >
                        {act.busy === `continue:${e.id}` ? <Spinner /> : '▶'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))
      ) : (
        <div className="wk-card biz-table-card">
          <table className="wk-table biz-report">
            <thead>
              <tr>
                <th>Project</th>
                {report.days.map((d) => (
                  <th key={d} className={`num ${d === today ? 'biz-today' : ''}`}>
                    {weekdayOf(d).slice(0, 3)} {Number(d.slice(8))}
                  </th>
                ))}
                <th className="num">Total</th>
                <th className="num">Billable</th>
                <th className="num">Amount</th>
              </tr>
            </thead>
            <tbody>
              {report.rows.map((r) => (
                <tr key={r.key}>
                  <td>
                    <div className="biz-chip">
                      <ColorDot color={r.color} />
                      <strong>{r.name}</strong>
                    </div>
                    {r.clientName && <div className="wk-muted wk-small">{r.clientName}</div>}
                  </td>
                  {r.days.map((s, i) => (
                    <td key={i} className={`num ${s ? '' : 'wk-muted'}`}>
                      {s ? formatDuration(s) : '—'}
                    </td>
                  ))}
                  <td className="num">
                    <strong>{formatDuration(r.seconds)}</strong>
                  </td>
                  <td className="num">{formatDuration(r.billableSeconds)}</td>
                  <td className="num">{moneyList(r.amounts)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="biz-report-total">
                <td>Total</td>
                {report.dayTotals.map((s, i) => (
                  <td key={i} className="num">
                    {s ? formatDuration(s) : '—'}
                  </td>
                ))}
                <td className="num">{formatDuration(report.seconds)}</td>
                <td className="num">{formatDuration(report.billableSeconds)}</td>
                <td className="num">{moneyList(report.amounts)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {editing && projects.data && tasks.data && <TimeEntryEditor entry={editing === 'new' ? null : editing} projects={projects.data} tasks={tasks.data} onClose={() => setEditing(null)} />}
      {billing && <BillTimeModal onClose={() => setBilling(false)} />}
    </div>
  );
}
