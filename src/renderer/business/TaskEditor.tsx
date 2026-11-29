import { useEffect, useState } from 'react';
import { browser } from '../bridge';
import { ErrorNote, Field, Modal, Spinner, useAsync } from '../components';
import { PRIORITIES, type TaskRow } from '../../business/types';
import { api } from './api';
import { LoadError } from './ClientsTab';
import { ConfirmDialog, PRIORITY_LABEL, useAction, useBiz, useGuardedClose, type Editor } from './shared';

type Form = { title: string; projectId: string; dueDate: string; priority: string; done: boolean };
const toForm = (t: TaskRow): Form => ({ title: t.title, projectId: t.projectId ? String(t.projectId) : '', dueDate: t.dueDate ?? '', priority: t.priority, done: t.done });

export function TaskEditor({ editor, active }: { editor: Extract<Editor, { kind: 'task' }>; active: boolean }) {
  const biz = useBiz();
  const isNew = editor.id == null;
  const loaded = useAsync(() => (editor.id ? api.getTask(editor.id) : Promise.resolve(null)), [editor.id]);
  const projects = useAsync(() => api.listProjects(), [biz.version]);
  const blank: Form = { title: '', projectId: editor.projectId ? String(editor.projectId) : '', dueDate: '', priority: 'normal', done: false };
  const [form, setForm] = useState<Form | null>(isNew ? blank : null);
  const [saved, setSaved] = useState<Form | null>(isNew ? blank : null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const save = useAction();
  const task = loaded.data;

  useEffect(() => {
    if (task && !form) {
      setForm(toForm(task));
      setSaved(toForm(task));
    }
  }, [task, form]);

  const dirty = !!form && !!saved && JSON.stringify(form) !== JSON.stringify(saved);
  const guard = useGuardedClose(dirty, biz.close);
  const onClose = active && !guard.dialog && !confirmDelete ? guard.request : () => {};
  const set = (patch: Partial<Form>) => setForm((f) => (f ? { ...f, ...patch } : f));

  const onSave = async () => {
    if (!form) return;
    const res = await save.run('save', () => api.saveTask({ ...form, id: editor.id ?? undefined, projectId: form.projectId ? Number(form.projectId) : null, dueDate: form.dueDate || null }));
    if (!res.ok) return;
    browser().toast(isNew ? 'Task added' : 'Task saved');
    biz.changed();
    biz.close();
  };
  const onDelete = async () => {
    const res = await save.run('delete', () => api.deleteTask(editor.id!));
    if (!res.ok) return;
    browser().toast('Task deleted');
    biz.changed();
    biz.close();
  };

  if (!form) {
    return (
      <Modal title="Task" onClose={onClose}>
        {loaded.loading ? <Spinner label="Loading task…" /> : <LoadError error={loaded.error} retry={loaded.reload} />}
      </Modal>
    );
  }

  return (
    <>
      <Modal
        title={isNew ? 'New task' : 'Edit task'}
        onClose={onClose}
        footer={
          <>
            {!isNew && (
              <button className="wk-btn danger" onClick={() => setConfirmDelete(true)} disabled={!!save.busy}>
                Delete
              </button>
            )}
            <span className="wk-spacer" />
            <button className="wk-btn" onClick={guard.request} disabled={!!save.busy}>
              Cancel
            </button>
            <button className="wk-btn primary" onClick={onSave} disabled={!!save.busy || !form.title.trim() || (!isNew && !dirty)}>
              {save.busy ? <Spinner /> : isNew ? 'Add task' : 'Save'}
            </button>
          </>
        }
      >
        <form
          className="biz-form"
          onSubmit={(e) => {
            e.preventDefault();
            onSave();
          }}
        >
          <Field label="Task *">
            <input className="wk-input" value={form.title} onChange={(e) => set({ title: e.target.value })} maxLength={300} autoFocus />
          </Field>
          <div className="wk-grid two">
            <Field label="Project">
              <select className="wk-select" value={form.projectId} onChange={(e) => set({ projectId: e.target.value })}>
                <option value="">No project</option>
                {(projects.data ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Due date">
              <input className="wk-input" type="date" value={form.dueDate} onChange={(e) => set({ dueDate: e.target.value })} />
            </Field>
            <Field label="Priority">
              <select className="wk-select" value={form.priority} onChange={(e) => set({ priority: e.target.value })}>
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {PRIORITY_LABEL[p]}
                  </option>
                ))}
              </select>
            </Field>
            <div className="wk-field biz-check-field">
              <label className="wk-check">
                <input type="checkbox" checked={form.done} onChange={(e) => set({ done: e.target.checked })} /> Done
              </label>
            </div>
          </div>
          <ErrorNote error={save.error} />
          <button type="submit" hidden />
        </form>
      </Modal>
      {guard.dialog}
      {confirmDelete && (
        <ConfirmDialog title="Delete this task?" confirmLabel="Delete task" onConfirm={onDelete} onCancel={() => setConfirmDelete(false)} busy={!!save.busy} error={save.error}>
          <p>“{form.title}” will be permanently deleted.</p>
        </ConfirmDialog>
      )}
    </>
  );
}
