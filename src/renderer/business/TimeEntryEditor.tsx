import { useMemo, useState } from 'react';
import { browser } from '../bridge';
import { ErrorNote, Field, Modal, Spinner } from '../components';
import { formatDay, today } from '../../business/dates';
import { formatMoney, minorToInput, parseMoney } from '../../business/money';
import { clockOf, defaultRate, formatDuration, parseClock, parseDuration, timeAmount } from '../../business/time-math';
import type { ProjectRow, TaskRow, TimeEntryRow } from '../../business/types';
import { api } from './api';
import { ProjectTaskFields } from './TimerCard';
import { ConfirmDialog, Segmented, useAction, useBiz, useGuardedClose } from './shared';

type Mode = 'times' | 'duration';
type Form = { date: string; mode: Mode; startTime: string; endTime: string; duration: string; projectId: string; taskId: string; description: string; billable: boolean; rate: string };

const timingOf = (f: Form) => JSON.stringify([f.date, f.mode, f.startTime, f.endTime, f.duration]);

/** What the typed timing works out to, or why it doesn't. */
function measure(f: Form): { seconds: number; nextDay: boolean } | { error: string } | null {
  if (f.mode === 'duration') {
    if (!f.duration.trim()) return null;
    const s = parseDuration(f.duration);
    return s == null ? { error: 'Enter a duration like 1:30, 1.5 or 90m (at most 24 hours).' } : { seconds: s, nextDay: false };
  }
  if (!f.startTime || !f.endTime) return null;
  const a = parseClock(f.startTime);
  const b = parseClock(f.endTime);
  if (a == null || b == null) return { error: 'Enter start and end times like 09:00.' };
  if (a === b) return { error: 'The end time is the same as the start time.' };
  return { seconds: ((b - a + 1440) % 1440) * 60, nextDay: b < a };
}

export function TimeEntryEditor({ entry, projects, tasks, onClose }: { entry: TimeEntryRow | null; projects: ProjectRow[]; tasks: TaskRow[]; onClose: () => void }) {
  const biz = useBiz();
  const isNew = !entry;
  const projectOf = (id: string) => projects.find((p) => String(p.id) === id) ?? null;
  const currencyOf = (id: string) => projectOf(id)?.currency ?? biz.company.defaultCurrency;
  const initial = useMemo<Form>(() => {
    if (!entry) {
      return { date: today(), mode: 'duration', startTime: '', endTime: '', duration: '', projectId: '', taskId: '', description: '', billable: true, rate: minorToInput(defaultRate(null, biz.company), biz.company.defaultCurrency) };
    }
    return {
      date: entry.date,
      mode: entry.startAt != null ? 'times' : 'duration',
      startTime: entry.startAt != null ? clockOf(entry.startAt) : '',
      endTime: entry.endAt != null ? clockOf(entry.endAt) : '',
      duration: entry.startAt == null ? formatDuration(entry.seconds) : '',
      projectId: entry.projectId ? String(entry.projectId) : '',
      taskId: entry.taskId ? String(entry.taskId) : '',
      description: entry.description,
      billable: entry.billable,
      rate: minorToInput(entry.hourlyRate, entry.currency),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry?.id]);
  const [form, setForm] = useState<Form>(initial);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const act = useAction();
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  const guard = useGuardedClose(dirty, onClose);
  const billed = entry?.invoiceId != null;
  const busy = !!act.busy;
  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));

  // A different project brings its own currency and default rate.
  const setProject = (patch: { projectId: string; taskId: string }) => {
    if (patch.projectId === form.projectId) return set(patch);
    const project = projectOf(patch.projectId);
    set({ ...patch, rate: minorToInput(defaultRate(project, biz.company), currencyOf(patch.projectId)) });
  };

  const currency = entry && form.projectId === (entry.projectId ? String(entry.projectId) : '') ? entry.currency : currencyOf(form.projectId);
  const measured = measure(form);
  // Unchanged timing is kept exactly as stored (a timer records seconds, and may have run past 24 hours).
  const keepsTiming = !isNew && timingOf(form) === timingOf(initial);
  const effective = keepsTiming && entry ? { seconds: entry.seconds, nextDay: false } : measured;
  const rate = parseMoney(form.rate || '0', currency);
  const amount = effective && 'seconds' in effective && rate != null ? timeAmount(effective.seconds, rate) : null;

  const save = async () => {
    if (rate == null) return act.setError(`"${form.rate}" isn't a valid ${currency} hourly rate.`);
    const input: Record<string, unknown> = {
      id: entry?.id,
      projectId: form.projectId ? Number(form.projectId) : null,
      taskId: form.taskId ? Number(form.taskId) : null,
      description: form.description,
      billable: form.billable,
      hourlyRate: rate,
    };
    if (!keepsTiming) {
      if (!form.date) return act.setError('Pick a date.');
      if (!measured) return act.setError(form.mode === 'duration' ? 'Enter how long you worked.' : 'Enter a start and an end time.');
      if ('error' in measured) return act.setError(measured.error);
      input.date = form.date;
      if (form.mode === 'times') Object.assign(input, { startTime: form.startTime, endTime: form.endTime });
      else input.seconds = measured.seconds;
    }
    const res = await act.run('save', () => api.saveTimeEntry(input));
    if (!res.ok) return;
    browser().toast(isNew ? `Added ${formatDuration(res.value.seconds)}` : 'Time entry saved');
    biz.changed();
    onClose();
  };

  const remove = async () => {
    const res = await act.run('delete', () => api.deleteTimeEntry(entry!.id));
    setConfirmDelete(false);
    if (!res.ok) return;
    browser().toast('Time entry deleted');
    biz.changed();
    onClose();
  };

  const unbill = async () => {
    const res = await act.run('unbill', () => api.unbillTimeEntry(entry!.id));
    if (!res.ok) return;
    browser().toast(`Removed from ${entry!.invoiceNumber ?? 'the invoice'}. The invoice itself wasn't changed.`);
    biz.changed();
    onClose();
  };

  const footer = (
    <>
      {!isNew && !billed && (
        <button className="wk-btn danger" onClick={() => setConfirmDelete(true)} disabled={busy}>
          Delete
        </button>
      )}
      {billed && (
        <button className="wk-btn" onClick={unbill} disabled={busy} title="Take this entry off its invoice so you can edit or bill it again">
          {act.busy === 'unbill' ? <Spinner /> : 'Mark as unbilled'}
        </button>
      )}
      <span className="wk-spacer" />
      <button className="wk-btn" onClick={guard.request} disabled={busy}>
        {dirty || isNew ? 'Cancel' : 'Close'}
      </button>
      {!billed && (
        <button className="wk-btn primary" onClick={save} disabled={busy || (!isNew && !dirty)}>
          {act.busy === 'save' ? <Spinner /> : isNew ? 'Add time' : 'Save'}
        </button>
      )}
    </>
  );

  return (
    <>
      <Modal title={isNew ? 'Add time' : 'Time entry'} onClose={!guard.dialog && !confirmDelete ? guard.request : () => {}} footer={footer}>
        {billed && (
          <div className="wk-note biz-note-row">
            <span>This time is billed on {entry!.invoiceNumber}, so it's locked. Mark it as unbilled to change it.</span>
            <button
              className="wk-btn small"
              onClick={() => {
                onClose();
                biz.open({ kind: 'invoice', id: entry!.invoiceId });
              }}
            >
              Open {entry!.invoiceNumber}
            </button>
          </div>
        )}
        <form
          className="biz-form"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <fieldset className="biz-fieldset" disabled={billed || busy}>
            <div className="wk-grid two">
              <Field label="Date *">
                <input className="wk-input" type="date" value={form.date} onChange={(e) => set({ date: e.target.value })} />
              </Field>
              <div className="wk-field">
                <span className="wk-label">Record as</span>
                <Segmented
                  label="Record as"
                  value={form.mode}
                  onChange={(mode) => set({ mode })}
                  options={[
                    { id: 'duration', label: 'Duration' },
                    { id: 'times', label: 'Start & end' },
                  ]}
                />
              </div>
            </div>
            {form.mode === 'times' ? (
              <div className="wk-grid two">
                <Field label="Start *">
                  <input className="wk-input" type="time" value={form.startTime} onChange={(e) => set({ startTime: e.target.value })} />
                </Field>
                <Field label="End *" hint={measured && 'nextDay' in measured && measured.nextDay ? <span className="biz-text-amber">Ends the next day</span> : undefined}>
                  <input className="wk-input" type="time" value={form.endTime} onChange={(e) => set({ endTime: e.target.value })} />
                </Field>
              </div>
            ) : (
              <Field label="Duration *" hint="For example 1:30, 1.5 or 90m.">
                <input className="wk-input" inputMode="decimal" placeholder="1:30" value={form.duration} onChange={(e) => set({ duration: e.target.value })} autoFocus={isNew} />
              </Field>
            )}
            {keepsTiming && entry && entry.seconds > 86400 && <p className="wk-muted wk-small">This entry ran for {formatDuration(entry.seconds)} (from a timer); its times are kept unless you change them.</p>}
            <div className="wk-field">
              <span className="wk-label">Project and task</span>
              <div className="biz-pair">
                <ProjectTaskFields projects={projects} tasks={tasks} projectId={form.projectId} taskId={form.taskId} onChange={setProject} disabled={billed || busy} />
              </div>
            </div>
            <Field label="Description">
              <input className="wk-input" value={form.description} maxLength={500} onChange={(e) => set({ description: e.target.value })} placeholder="What did you work on?" />
            </Field>
            <div className="wk-grid two">
              <Field label={`Hourly rate (${currency})`} hint={projectOf(form.projectId)?.hourlyRate != null ? 'Default from the project' : 'Default from your business details'}>
                <input className="wk-input" inputMode="decimal" value={form.rate} onChange={(e) => set({ rate: e.target.value })} placeholder="0.00" />
              </Field>
              <div className="wk-field biz-check-field">
                <label className="wk-check">
                  <input type="checkbox" checked={form.billable} onChange={(e) => set({ billable: e.target.checked })} />
                  Billable
                </label>
              </div>
            </div>
          </fieldset>
          <div className="biz-entry-sum" aria-live="polite">
            {effective && 'error' in effective ? (
              <span className="biz-text-red">{effective.error}</span>
            ) : effective ? (
              <>
                <strong>{formatDuration(effective.seconds)}</strong>
                {form.billable && amount != null && <span className="wk-muted">· {formatMoney(amount, currency)} billable</span>}
                {!form.billable && <span className="wk-muted">· not billable</span>}
                {form.date && <span className="wk-muted">· {formatDay(form.date)}</span>}
              </>
            ) : (
              <span className="wk-muted">Enter {form.mode === 'duration' ? 'a duration' : 'start and end times'}.</span>
            )}
          </div>
          <ErrorNote error={act.error} />
          <button type="submit" hidden />
        </form>
      </Modal>
      {guard.dialog}
      {confirmDelete && (
        <ConfirmDialog title="Delete this time entry?" confirmLabel="Delete entry" onConfirm={remove} onCancel={() => setConfirmDelete(false)} busy={busy}>
          <p>{formatDuration(entry!.seconds)} on {formatDay(entry!.date)} will be permanently deleted.</p>
        </ConfirmDialog>
      )}
    </>
  );
}
