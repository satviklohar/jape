import { Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { browser } from '../bridge';
import { EmptyState, ErrorNote, Spinner, useAsync } from '../components';
import { addDays, formatDay, today as todayDay } from '../../business/dates';
import { formatMoney } from '../../business/money';
import { sumByCurrency } from '../../business/overview';
import { isOpenProposal, proposalStatus } from '../../business/proposal-math';
import type { ProposalDisplayStatus, ProposalRow } from '../../business/types';
import { api } from './api';
import { LoadError } from './ClientsTab';
import { moneyList, plural, ProposalStatusBadge, Segmented, useAction, useBiz } from './shared';

type Filter = 'all' | 'open' | ProposalDisplayStatus;

const EXPIRING_DAYS = 7;

export function ProposalsTab() {
  const biz = useBiz();
  const { data, error, loading, reload } = useAsync(() => api.listProposals(), [biz.version]);
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const exporting = useAction();
  const today = todayDay();

  const proposals = useMemo(() => (data ?? []).map((p) => ({ p, status: proposalStatus(p, today) })), [data, today]);
  const matches = (p: ProposalRow, s: ProposalDisplayStatus, f: Filter) => f === 'all' || s === f || (f === 'open' && isOpenProposal(p, today));
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return proposals.filter(({ p, status }) => matches(p, status, filter) && (!q || [p.number, p.title, p.clientName, p.projectName ?? ''].some((f) => f.toLowerCase().includes(q))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [proposals, filter, query]);

  const exportPdf = async (p: ProposalRow) => {
    const res = await exporting.run(`export:${p.id}`, () => api.exportProposalPdf(p.id));
    if (res.ok && !res.value.cancelled) {
      biz.exported(res.value.path);
      browser().toast(`Saved ${p.number}.pdf`);
    }
  };

  if (!data) return loading ? <Spinner label="Loading proposals…" /> : <LoadError error={error} retry={reload} />;

  const count = (f: Filter) => proposals.filter(({ p, status }) => matches(p, status, f)).length;
  const money = (rows: { p: ProposalRow }[]) => sumByCurrency(rows.map(({ p }) => ({ currency: p.currency, amount: p.total })));
  const awaiting = proposals.filter(({ p, status }) => status === 'sent' && isOpenProposal(p, today));
  const expiring = proposals.filter(({ p }) => isOpenProposal(p, today) && p.validUntil <= addDays(today, EXPIRING_DAYS));
  const won = proposals.filter(({ status }) => status === 'accepted');
  const decided = proposals.filter(({ status }) => status === 'accepted' || status === 'declined').length;

  return (
    <div className="wk-stack">
      {data.length > 0 && (
        <div className="wk-grid three">
          <div className="wk-stat">
            <span>Awaiting an answer</span>
            <strong className="biz-money-stat">{moneyList(money(awaiting))}</strong>
            <small className="wk-muted">{plural(awaiting.length, 'sent proposal')}, still valid</small>
          </div>
          <div className={`wk-stat ${expiring.length ? 'biz-stat-warn' : ''}`}>
            <span>Expiring within {EXPIRING_DAYS} days</span>
            <strong>{expiring.length}</strong>
            <small className="wk-muted">{expiring.length ? moneyList(money(expiring)) : 'Nothing about to lapse'}</small>
          </div>
          <div className="wk-stat">
            <span>Accepted</span>
            <strong className="biz-money-stat">{moneyList(money(won))}</strong>
            <small className="wk-muted">{decided ? `${Math.round((won.length / decided) * 100)}% of answered proposals` : 'No answers yet'}</small>
          </div>
        </div>
      )}

      <div className="wk-row">
        <input className="wk-input biz-search" type="search" placeholder="Search number, title, client…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search proposals" />
        <Segmented
          label="Filter proposals"
          value={filter}
          onChange={setFilter}
          options={[
            { id: 'all', label: 'All', count: proposals.length },
            { id: 'open', label: 'Open', count: count('open') },
            { id: 'draft', label: 'Drafts', count: count('draft') },
            { id: 'sent', label: 'Sent', count: count('sent') },
            { id: 'accepted', label: 'Accepted', count: count('accepted') },
            { id: 'declined', label: 'Declined', count: count('declined') },
            { id: 'expired', label: 'Expired', count: count('expired') },
          ]}
        />
        <span className="wk-spacer" />
        <button className="wk-btn primary" onClick={() => biz.open({ kind: 'proposal', id: null })}>
          <Plus size={14} />
          New proposal
        </button>
      </div>
      <ErrorNote error={error || exporting.error} />

      {data.length === 0 ? (
        <EmptyState
          title="No proposals yet"
          text="Write a proposal (a quote) for new work: an introduction, the scope, a timeline and your terms, with priced line items. Export a PDF to send yourself, record the answer, and turn an accepted proposal into an invoice in one click. Jape never sends anything for you."
          action={
            <button className="wk-btn primary" onClick={() => biz.open({ kind: 'proposal', id: null })}>
              Write your first proposal
            </button>
          }
        />
      ) : shown.length === 0 ? (
        <EmptyState
          title="No matching proposals"
          text="Try a different search or filter."
          action={
            <button
              className="wk-btn small"
              onClick={() => {
                setFilter('all');
                setQuery('');
              }}
            >
              Show all proposals
            </button>
          }
        />
      ) : (
        <div className="wk-card biz-table-card">
          <table className="wk-table">
            <thead>
              <tr>
                <th>Number</th>
                <th>Proposal</th>
                <th>Issued</th>
                <th>Valid until</th>
                <th>Status</th>
                <th className="num">Total</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {shown.map(({ p, status }) => {
                const soon = isOpenProposal(p, today) && p.validUntil <= addDays(today, EXPIRING_DAYS);
                return (
                  <tr key={p.id} className="clickable" onClick={() => biz.open({ kind: 'proposal', id: p.id })}>
                    <td>
                      <strong>{p.number}</strong>
                    </td>
                    <td>
                      <span className="biz-ellipsis biz-cell-title">{p.title}</span>
                      <div className="wk-muted wk-small">
                        {p.clientName}
                        {p.projectName ? ` · ${p.projectName}` : ''}
                      </div>
                    </td>
                    <td className="wk-small">{formatDay(p.issueDate)}</td>
                    <td className={`wk-small ${soon ? 'biz-text-amber' : ''}`}>{formatDay(p.validUntil)}</td>
                    <td>
                      <ProposalStatusBadge status={status} />
                      {p.invoiceNumber && <div className="wk-muted wk-small">Invoiced as {p.invoiceNumber}</div>}
                    </td>
                    <td className="num">
                      <strong>{formatMoney(p.total, p.currency)}</strong>
                    </td>
                    <td className="num">
                      <button
                        className="wk-btn small ghost"
                        disabled={!!exporting.busy}
                        onClick={(e) => {
                          e.stopPropagation();
                          exportPdf(p);
                        }}
                        title="Export as PDF"
                      >
                        {exporting.busy === `export:${p.id}` ? <Spinner /> : 'PDF'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="biz-report-total">
                <td colSpan={5}>
                  {plural(shown.length, 'proposal')}
                  {filter !== 'all' || query ? ' shown' : ''}
                </td>
                <td className="num" colSpan={2}>
                  {moneyList(money(shown))}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}
