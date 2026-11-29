import { Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { browser } from '../bridge';
import { EmptyState, ErrorNote, Spinner, useAsync } from '../components';
import { formatDay, today as todayDay } from '../../business/dates';
import type { ClientStatus } from '../../business/types';
import { api } from './api';
import { ClientStatusBadge, DueDate, Segmented, useBiz } from './shared';

type Filter = 'all' | ClientStatus | 'followup';

export const displayHost = (url: string) => url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');

export function ClientsTab() {
  const biz = useBiz();
  const { data, error, loading, reload } = useAsync(() => api.listClients(), [biz.version]);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const today = todayDay();

  const clients = data ?? [];
  const dueFollowUp = (c: { followUp: string | null }) => !!c.followUp && c.followUp <= today;
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return clients.filter(
      (c) =>
        (filter === 'all' || (filter === 'followup' ? dueFollowUp(c) : c.status === filter)) &&
        (!q || [c.name, c.company, c.email, c.phone, c.website, c.notes].some((f) => f.toLowerCase().includes(q))),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clients, query, filter, today]);

  const count = (s: ClientStatus) => clients.filter((c) => c.status === s).length;
  const followUps = clients.filter(dueFollowUp).length;

  if (!data) return loading ? <Spinner label="Loading clients…" /> : <LoadError error={error} retry={reload} />;

  return (
    <div className="wk-stack">
      <div className="wk-row">
        <input className="wk-input biz-search" type="search" placeholder="Search name, company, email…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search clients" />
        <Segmented
          label="Filter clients"
          value={filter}
          onChange={setFilter}
          options={[
            { id: 'all', label: 'All', count: clients.length },
            { id: 'lead', label: 'Leads', count: count('lead') },
            { id: 'active', label: 'Active', count: count('active') },
            { id: 'past', label: 'Past', count: count('past') },
            ...(followUps ? [{ id: 'followup' as const, label: 'Follow up now', count: followUps }] : []),
          ]}
        />
        <span className="wk-spacer" />
        <button className="wk-btn primary" onClick={() => biz.open({ kind: 'client', id: null })}>
          <Plus size={14} />
          New client
        </button>
      </div>
      <ErrorNote error={error} />

      {clients.length === 0 ? (
        <EmptyState
          title="No clients yet"
          text="Add the people and companies you work with — leads you're talking to, active clients, and past ones. Set a follow-up date and Jape reminds you on the Overview."
          action={
            <button className="wk-btn primary" onClick={() => biz.open({ kind: 'client', id: null })}>
              Add your first client
            </button>
          }
        />
      ) : shown.length === 0 ? (
        <EmptyState
          title="No matching clients"
          text="Try a different search or filter."
          action={
            <button
              className="wk-btn small"
              onClick={() => {
                setQuery('');
                setFilter('all');
              }}
            >
              Clear filters
            </button>
          }
        />
      ) : (
        <div className="wk-card biz-table-card">
          <table className="wk-table">
            <thead>
              <tr>
                <th>Client</th>
                <th>Contact</th>
                <th>Website</th>
                <th>Status</th>
                <th>Follow-up</th>
                <th>Last contact</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((c) => (
                <tr key={c.id} className={`clickable ${dueFollowUp(c) && c.followUp! < today ? 'biz-row-alert' : ''}`} onClick={() => biz.open({ kind: 'client', id: c.id })}>
                  <td>
                    <strong>{c.name}</strong>
                    {c.company && <div className="wk-muted wk-small">{c.company}</div>}
                  </td>
                  <td className="wk-small">
                    {c.email && <div>{c.email}</div>}
                    {c.phone && <div className="wk-muted">{c.phone}</div>}
                    {!c.email && !c.phone && <span className="wk-muted">—</span>}
                  </td>
                  <td>
                    {c.website ? (
                      <button
                        className="biz-link"
                        title={`Open ${c.website} in a new tab`}
                        onClick={(e) => {
                          e.stopPropagation();
                          browser().openUrl(c.website, { newTab: true });
                        }}
                      >
                        {displayHost(c.website)}
                      </button>
                    ) : (
                      <span className="wk-muted">—</span>
                    )}
                  </td>
                  <td>
                    <ClientStatusBadge status={c.status} />
                  </td>
                  <td>
                    <DueDate date={c.followUp} today={today} />
                  </td>
                  <td className="wk-small">{c.lastContact ? formatDay(c.lastContact) : <span className="wk-muted">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function LoadError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <div className="wk-stack biz-load-error">
      <ErrorNote error={error ?? 'Something went wrong.'} />
      <div>
        <button className="wk-btn" onClick={retry}>
          Try again
        </button>
      </div>
    </div>
  );
}
