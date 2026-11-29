import { X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { browser } from '../bridge';
import { EmptyState, ErrorNote, Spinner, useAsync } from '../components';
import { today as todayDay } from '../../business/dates';
import { PRIORITIES, type Priority, type TaskRow } from '../../business/types';
import { api } from './api';
import { LoadError } from './ClientsTab';
import { ColorDot, DueDate, PRIORITY_LABEL, PriorityBadge, Segmented, useAction, useBiz } from './shared';

type Show = 'open' | 'done' | 'all';

export function TasksTab() {
  const biz = useBiz();
  const tasks = useAsync(() => api.listTasks(), [biz.version]);
  const projects = useAsync(() => api.listProjects(), [biz.version]);
  const [show, setShow] = useState<Show>('open');
  const [projectFilter, setProjectFilter] = useState('all'); // 'all' | 'none' | project id
  const [draft, setDraft] = useState({ title: '', projectId: '', dueDate: '', priority: 'normal' as Priority });
  const add = useAction();
  const toggle = useAction();
  const today = todayDay();

  const list = tasks.data ?? [];
  const byProject = (t: TaskRow) => projectFilter === 'all' || (projectFilter === 'none' ? t.projectId == null : String(t.projectId) === projectFilter);
  const shown = useMemo(() => list.filter((t) => byProject(t) && (show === 'all' || (show === 'done' ? t.done : !t.done))), [list, show, projectFilter]); // eslint-disable-line react-hooks/exhaustive-deps
  const inProject = list.filter(byProject);

  const quickAdd = async () => {
    const res = await add.run('add', () =>
      api.saveTask({ title: draft.title, projectId: draft.projectId ? Number(draft.projectId) : null, dueDate: draft.dueDate || null, priority: draft.priority }),
    );
    if (!res.ok) return;
    setDraft((d) => ({ ...d, title: '' }));
    if (show === 'done') setShow('open');
    biz.changed();
  };

  const setDone = async (t: TaskRow, done: boolean) => {
    // Update the row right away; the reload confirms it.
    tasks.setData((rows) => rows?.map((r) => (r.id === t.id ? { ...r, done } : r)) ?? rows);
    const res = await toggle.run('toggle', () => api.setTaskDone(t.id, done));
    if (res.ok && done) browser().toast(`Done: ${t.title}`);
    biz.changed();
  };

  const remove = async (t: TaskRow) => {
    const res = await toggle.run('remove', () => api.deleteTask(t.id));
    if (res.ok) browser().toast('Task deleted');
    biz.changed();
  };

  if (!tasks.data) return tasks.loading ? <Spinner label="Loading tasks…" /> : <LoadError error={tasks.error} retry={tasks.reload} />;

  return (
    <div className="wk-stack">
      <form
        className="wk-card biz-quick-add"
        onSubmit={(e) => {
          e.preventDefault();
          if (draft.title.trim()) quickAdd();
        }}
      >
        <input className="wk-input biz-grow" placeholder="Add a task and press Enter…" value={draft.title} maxLength={300} onChange={(e) => setDraft({ ...draft, title: e.target.value })} aria-label="New task" />
        <select className="wk-select" value={draft.projectId} onChange={(e) => setDraft({ ...draft, projectId: e.target.value })} aria-label="Project">
          <option value="">No project</option>
          {(projects.data ?? []).filter((p) => p.status !== 'done').map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <input className="wk-input" type="date" value={draft.dueDate} onChange={(e) => setDraft({ ...draft, dueDate: e.target.value })} aria-label="Due date" />
        <select className="wk-select" value={draft.priority} onChange={(e) => setDraft({ ...draft, priority: e.target.value as Priority })} aria-label="Priority">
          {PRIORITIES.map((p) => (
            <option key={p} value={p}>
              {PRIORITY_LABEL[p]} priority
            </option>
          ))}
        </select>
        <button className="wk-btn primary" disabled={!draft.title.trim() || !!add.busy}>
          {add.busy ? <Spinner /> : 'Add'}
        </button>
      </form>
      <ErrorNote error={add.error || toggle.error} />

      <div className="wk-row">
        <Segmented
          label="Show tasks"
          value={show}
          onChange={setShow}
          options={[
            { id: 'open', label: 'Open', count: inProject.filter((t) => !t.done).length },
            { id: 'done', label: 'Done', count: inProject.filter((t) => t.done).length },
            { id: 'all', label: 'All', count: inProject.length },
          ]}
        />
        <select className="wk-select biz-auto" value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)} aria-label="Filter by project">
          <option value="all">All projects</option>
          <option value="none">No project</option>
          {(projects.data ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </div>

      {list.length === 0 ? (
        <EmptyState title="No tasks yet" text="Type a task above and press Enter. Give it a due date and it shows up on the Overview when it's close." />
      ) : shown.length === 0 ? (
        <EmptyState title={show === 'open' ? 'All done here' : 'Nothing to show'} text={show === 'open' ? 'No open tasks match this filter. Nice work.' : 'No tasks match this filter.'} />
      ) : (
        <div className="wk-card biz-table-card">
          <table className="wk-table">
            <thead>
              <tr>
                <th className="biz-check-col" aria-label="Done" />
                <th>Task</th>
                <th>Project</th>
                <th>Due</th>
                <th>Priority</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {shown.map((t) => {
                const overdue = !t.done && !!t.dueDate && t.dueDate < today;
                return (
                  <tr key={t.id} className={`${t.done ? 'biz-done' : ''} ${overdue ? 'biz-row-alert' : ''}`}>
                    <td className="biz-check-col">
                      <input type="checkbox" checked={t.done} onChange={(e) => setDone(t, e.target.checked)} aria-label={`Mark ${t.title} as ${t.done ? 'not done' : 'done'}`} />
                    </td>
                    <td>
                      <button className="biz-plain biz-task-title" onClick={() => biz.open({ kind: 'task', id: t.id })}>
                        {t.title}
                      </button>
                    </td>
                    <td className="wk-small">
                      {t.projectName ? (
                        <button className="biz-plain biz-chip" onClick={() => biz.open({ kind: 'project', id: t.projectId! })}>
                          <ColorDot color={t.projectColor} /> {t.projectName}
                        </button>
                      ) : (
                        <span className="wk-muted">—</span>
                      )}
                    </td>
                    <td>
                      <DueDate date={t.dueDate} today={today} quiet={t.done} />
                    </td>
                    <td>
                      <PriorityBadge priority={t.priority} />
                    </td>
                    <td className="num">
                      <button className="wk-btn ghost small" onClick={() => remove(t)} aria-label={`Delete ${t.title}`} title="Delete task">
                        <X size={14} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
