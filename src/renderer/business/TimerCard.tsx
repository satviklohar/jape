import { useEffect, useState } from 'react';
import { browser } from '../bridge';
import { ErrorNote, Spinner } from '../components';
import { dayOf, formatDay, today } from '../../business/dates';
import { clockOf, elapsedSeconds, formatClock, formatDuration } from '../../business/time-math';
import type { ProjectRow, TaskRow, TimeEntryRow } from '../../business/types';
import { api } from './api';
import { ConfirmDialog, useAction, useBiz, useNow } from './shared';

type Draft = { description: string; projectId: string; taskId: string; billable: boolean; startDate: string; startTime: string };

const LONG_RUN_SECONDS = 10 * 3600;

const fromTimer = (t: TimeEntryRow): Draft => ({
  description: t.description,
  projectId: t.projectId ? String(t.projectId) : '',
  taskId: t.taskId ? String(t.taskId) : '',
  billable: t.billable,
  startDate: dayOf(new Date(t.startAt!)),
  startTime: clockOf(t.startAt!),
});
const blank = (): Draft => ({ description: '', projectId: '', taskId: '', billable: true, startDate: today(), startTime: '' });

/** Project and task pickers shared by the timer and the entry editor. Tasks follow the project. */
export function ProjectTaskFields({
  projects,
  tasks,
  projectId,
  taskId,
  onChange,
  disabled,
}: {
  projects: ProjectRow[];
  tasks: TaskRow[];
  projectId: string;
  taskId: string;
  onChange: (patch: { projectId: string; taskId: string }) => void;
  disabled?: boolean;
}) {
  const open = tasks.filter((t) => (!t.done || String(t.id) === taskId) && (projectId ? String(t.projectId) === projectId : true));
  return (
    <>
      <select className="wk-select" value={projectId} disabled={disabled} onChange={(e) => onChange({ projectId: e.target.value, taskId: '' })} aria-label="Project">
        <option value="">No project</option>
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
            {p.clientName ? ` · ${p.clientName}` : ''}
          </option>
        ))}
      </select>
      <select
        className="wk-select"
        value={taskId}
        disabled={disabled || open.length === 0}
        onChange={(e) => {
          const task = tasks.find((t) => String(t.id) === e.target.value);
          onChange({ taskId: e.target.value, projectId: task?.projectId ? String(task.projectId) : projectId });
        }}
        aria-label="Task"
      >
        <option value="">{open.length ? 'No task' : projectId ? 'No open tasks' : 'No task'}</option>
        {open.map((t) => (
          <option key={t.id} value={t.id}>
            {t.title}
          </option>
        ))}
      </select>
    </>
  );
}

/** Starts a timer, or shows the running one with its live elapsed time. */
export function TimerCard({ projects, tasks }: { projects: ProjectRow[]; tasks: TaskRow[] }) {
  const biz = useBiz();
  const timer = biz.timer;
  const now = useNow(!!timer);
  const [draft, setDraft] = useState<Draft>(() => (timer ? fromTimer(timer) : blank()));
  const [base, setBase] = useState<Draft | null>(timer ? fromTimer(timer) : null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const act = useAction();

  // Follow the timer when it starts, stops or changes elsewhere (e.g. stopped from the header).
  const timerKey = timer ? `${timer.id}:${timer.updatedAt}` : 'none';
  useEffect(() => {
    if (timer) {
      setDraft(fromTimer(timer));
      setBase(fromTimer(timer));
    } else if (base) {
      setDraft(blank());
      setBase(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timerKey]);

  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const fields = () => ({
    description: draft.description,
    projectId: draft.projectId ? Number(draft.projectId) : null,
    taskId: draft.taskId ? Number(draft.taskId) : null,
    billable: draft.billable,
  });
  const dirty = !!timer && !!base && JSON.stringify(draft) !== JSON.stringify(base);

  const start = async () => {
    const res = await act.run('start', () => api.startTimer(fields()));
    if (!res.ok) return;
    biz.setTimer(res.value);
    browser().toast('Timer started');
  };
  const save = async () => {
    const timing = draft.startTime !== base?.startTime || draft.startDate !== base?.startDate ? { startDate: draft.startDate, startTime: draft.startTime } : {};
    const res = await act.run('save', () => api.updateTimer({ ...fields(), ...timing }));
    if (!res.ok) return;
    biz.setTimer(res.value);
    browser().toast('Timer updated');
  };
  const stop = async () => {
    // Pending edits are saved first so the entry records what's on screen.
    if (dirty) {
      const timing = draft.startTime !== base?.startTime || draft.startDate !== base?.startDate ? { startDate: draft.startDate, startTime: draft.startTime } : {};
      const saved = await act.run('stop', () => api.updateTimer({ ...fields(), ...timing }));
      if (!saved.ok) return;
    }
    const res = await act.run('stop', () => api.stopTimer());
    if (!res.ok) {
      biz.changed();
      return;
    }
    biz.setTimer(null);
    browser().toast(`Timer stopped · ${formatDuration(res.value.seconds)} recorded`);
  };
  const discard = async () => {
    const res = await act.run('discard', () => api.discardTimer());
    setConfirmDiscard(false);
    if (!res.ok) return;
    biz.setTimer(null);
    browser().toast('Timer discarded');
  };

  const busy = !!act.busy;
  const elapsed = timer?.startAt != null ? elapsedSeconds(timer.startAt, now) : 0;

  return (
    <section className={`wk-card biz-timer ${timer ? 'running' : ''}`} aria-label="Timer">
      <form
        className="biz-timer-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (!timer) start();
          else if (dirty) save();
        }}
      >
        <input className="wk-input biz-grow" placeholder={timer ? 'What are you working on?' : 'What are you working on? (optional)'} value={draft.description} maxLength={500} onChange={(e) => set({ description: e.target.value })} aria-label="Description" disabled={busy} />
        <ProjectTaskFields projects={projects} tasks={tasks} projectId={draft.projectId} taskId={draft.taskId} onChange={set} disabled={busy} />
        <label className="wk-check biz-nw" title="Billable time can be turned into an invoice">
          <input type="checkbox" checked={draft.billable} onChange={(e) => set({ billable: e.target.checked })} disabled={busy} />
          Billable
        </label>
        {timer ? (
          <>
            <span className="biz-timer-clock" aria-live="off">
              <span className="biz-rec" aria-hidden="true" />
              {formatClock(elapsed)}
            </span>
            <button type="button" className="wk-btn primary" onClick={stop} disabled={busy}>
              {act.busy === 'stop' ? <Spinner /> : 'Stop'}
            </button>
          </>
        ) : (
          <button className="wk-btn primary" disabled={busy}>
            {act.busy === 'start' ? <Spinner /> : 'Start timer'}
          </button>
        )}
        <button type="submit" hidden />
      </form>
      {timer && (
        <div className="biz-timer-row biz-timer-sub">
          <span className="wk-muted wk-small">Started</span>
          <input className="wk-input biz-auto" type="date" value={draft.startDate} max={today()} onChange={(e) => set({ startDate: e.target.value })} aria-label="Start date" disabled={busy} />
          <input className="wk-input biz-auto" type="time" value={draft.startTime} onChange={(e) => set({ startTime: e.target.value })} aria-label="Start time" disabled={busy} />
          <span className="wk-muted wk-small">{draft.startDate !== today() && draft.startDate ? formatDay(draft.startDate) : ''}</span>
          <span className="wk-spacer" />
          {dirty && (
            <>
              <button type="button" className="wk-btn small ghost" onClick={() => setDraft(base!)} disabled={busy}>
                Undo changes
              </button>
              <button type="button" className="wk-btn small" onClick={save} disabled={busy}>
                {act.busy === 'save' ? <Spinner /> : 'Save changes'}
              </button>
            </>
          )}
          <button type="button" className="wk-btn small ghost danger" onClick={() => setConfirmDiscard(true)} disabled={busy}>
            Discard
          </button>
        </div>
      )}
      {timer && elapsed > LONG_RUN_SECONDS && (
        <div className="wk-note">This timer has been running for over {Math.floor(elapsed / 3600)} hours. If you forgot to stop it, correct the start time above, or stop it and edit the entry.</div>
      )}
      <ErrorNote error={act.error} />
      {confirmDiscard && (
        <ConfirmDialog title="Discard this timer?" confirmLabel="Discard timer" onConfirm={discard} onCancel={() => setConfirmDiscard(false)} busy={busy}>
          <p>The {formatDuration(elapsed)} on this timer won't be recorded.</p>
        </ConfirmDialog>
      )}
    </section>
  );
}
