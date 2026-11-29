import { Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { EmptyState, ErrorNote, Spinner, useAsync } from '../components';
import { today as todayDay } from '../../business/dates';
import { formatMoney } from '../../business/money';
import type { ProjectRow } from '../../business/types';
import { api } from './api';
import { LoadError } from './ClientsTab';
import { DueDate, ProjectStatusBadge, Segmented, useBiz } from './shared';

type Filter = 'current' | 'on_hold' | 'done' | 'all';
const inFilter = (p: ProjectRow, f: Filter) =>
  f === 'all' || (f === 'current' ? p.status === 'active' || p.status === 'planning' : p.status === f);

export function ProjectsTab() {
  const biz = useBiz();
  const { data, error, loading, reload } = useAsync(() => api.listProjects(), [biz.version]);
  const [filter, setFilter] = useState<Filter>('current');
  const [query, setQuery] = useState('');
  const today = todayDay();
  const projects = data ?? [];

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return projects.filter((p) => inFilter(p, filter) && (!q || [p.name, p.clientName ?? '', p.description].some((f) => f.toLowerCase().includes(q))));
  }, [projects, filter, query]);

  if (!data) return loading ? <Spinner label="Loading projects…" /> : <LoadError error={error} retry={reload} />;

  const count = (f: Filter) => projects.filter((p) => inFilter(p, f)).length;

  return (
    <div className="wk-stack">
      <div className="wk-row">
        <input className="wk-input biz-search" type="search" placeholder="Search projects…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search projects" />
        <Segmented
          label="Filter projects"
          value={filter}
          onChange={setFilter}
          options={[
            { id: 'current', label: 'Current', count: count('current') },
            { id: 'on_hold', label: 'On hold', count: count('on_hold') },
            { id: 'done', label: 'Done', count: count('done') },
            { id: 'all', label: 'All', count: projects.length },
          ]}
        />
        <span className="wk-spacer" />
        <button className="wk-btn primary" onClick={() => biz.open({ kind: 'project', id: null })}>
          <Plus size={14} />
          New project
        </button>
      </div>
      <ErrorNote error={error} />

      {projects.length === 0 ? (
        <EmptyState
          title="No projects yet"
          text="A project groups the tasks and invoices for a piece of work. Give it a client, a deadline and a budget to keep track of progress."
          action={
            <button className="wk-btn primary" onClick={() => biz.open({ kind: 'project', id: null })}>
              Create your first project
            </button>
          }
        />
      ) : shown.length === 0 ? (
        <EmptyState
          title="No projects here"
          text={query ? 'Nothing matches your search.' : 'No projects have this status.'}
          action={
            <button
              className="wk-btn small"
              onClick={() => {
                setQuery('');
                setFilter('all');
              }}
            >
              Show all projects
            </button>
          }
        />
      ) : (
        <div className="biz-cards">
          {shown.map((p) => {
            const overdue = p.status !== 'done' && !!p.deadline && p.deadline < today;
            const done = p.totalTasks - p.openTasks;
            return (
              <button key={p.id} className={`biz-project ${overdue ? 'alert' : ''}`} style={{ ['--pc' as string]: p.color }} onClick={() => biz.open({ kind: 'project', id: p.id })}>
                <div className="wk-row biz-nowrap">
                  <strong className="biz-grow biz-ellipsis">{p.name}</strong>
                  <ProjectStatusBadge status={p.status} />
                </div>
                <span className="wk-muted wk-small biz-ellipsis">{p.clientName ?? 'No client'}</span>
                {p.description && <p className="biz-clamp wk-small">{p.description}</p>}
                <div className="biz-progress" aria-label={`${done} of ${p.totalTasks} tasks done`}>
                  <span style={{ width: `${p.totalTasks ? (done / p.totalTasks) * 100 : 0}%` }} />
                </div>
                <div className="wk-row wk-small biz-card-foot">
                  <span className="wk-muted">{p.totalTasks ? `${done}/${p.totalTasks} tasks` : 'No tasks'}</span>
                  {p.budget != null && <span className="wk-muted">· {formatMoney(p.budget, p.currency)}</span>}
                  <span className="wk-spacer" />
                  {p.deadline && <DueDate date={p.deadline} today={today} quiet={p.status === 'done'} />}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
