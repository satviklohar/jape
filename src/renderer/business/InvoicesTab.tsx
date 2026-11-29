import { Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { browser } from '../bridge';
import { EmptyState, ErrorNote, Spinner, useAsync } from '../components';
import { formatDay, monthOf, today as todayDay } from '../../business/dates';
import { displayStatus } from '../../business/invoice-math';
import { formatMoney } from '../../business/money';
import { sumByCurrency } from '../../business/overview';
import type { InvoiceDisplayStatus, InvoiceRow } from '../../business/types';
import { api } from './api';
import { LoadError } from './ClientsTab';
import { InvoiceStatusBadge, moneyList, Segmented, useAction, useBiz } from './shared';

type Filter = 'all' | InvoiceDisplayStatus | 'unpaid';

export function InvoicesTab() {
  const biz = useBiz();
  const { data, error, loading, reload } = useAsync(() => api.listInvoices(), [biz.version]);
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const exporting = useAction();
  const today = todayDay();

  const invoices = useMemo(() => (data ?? []).map((inv) => ({ inv, status: displayStatus(inv, today) })), [data, today]);
  const matches = (s: InvoiceDisplayStatus, f: Filter) => f === 'all' || s === f || (f === 'unpaid' && (s === 'sent' || s === 'overdue'));
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return invoices.filter(({ inv, status }) => matches(status, filter) && (!q || [inv.number, inv.clientName, inv.projectName ?? '', inv.notes].some((f) => f.toLowerCase().includes(q))));
  }, [invoices, filter, query]);

  const exportPdf = async (inv: InvoiceRow) => {
    const res = await exporting.run(`export:${inv.id}`, () => api.exportInvoicePdf(inv.id));
    if (res.ok && !res.value.cancelled) {
      biz.exported(res.value.path);
      browser().toast(`Saved ${inv.number}.pdf`);
    }
  };

  if (!data) return loading ? <Spinner label="Loading invoices…" /> : <LoadError error={error} retry={reload} />;

  const count = (f: Filter) => invoices.filter(({ status }) => matches(status, f)).length;
  const unpaid = invoices.filter(({ status }) => status === 'sent' || status === 'overdue').map(({ inv }) => ({ currency: inv.currency, amount: inv.total }));
  const overdue = invoices.filter(({ status }) => status === 'overdue').map(({ inv }) => ({ currency: inv.currency, amount: inv.total }));
  const paidMonth = invoices
    .filter(({ inv }) => inv.status === 'paid' && inv.paidDate && monthOf(inv.paidDate) === monthOf(today))
    .map(({ inv }) => ({ currency: inv.currency, amount: inv.total }));

  return (
    <div className="wk-stack">
      {data.length > 0 && (
        <div className="wk-grid three">
          <div className="wk-stat">
            <span>Outstanding</span>
            <strong className="biz-money-stat">{moneyList(sumByCurrency(unpaid))}</strong>
          </div>
          <div className={`wk-stat ${overdue.length ? 'biz-stat-alert' : ''}`}>
            <span>Overdue</span>
            <strong className="biz-money-stat">{moneyList(sumByCurrency(overdue))}</strong>
          </div>
          <div className="wk-stat">
            <span>Paid this month</span>
            <strong className="biz-money-stat">{moneyList(sumByCurrency(paidMonth))}</strong>
          </div>
        </div>
      )}

      <div className="wk-row">
        <input className="wk-input biz-search" type="search" placeholder="Search number, client, project…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search invoices" />
        <Segmented
          label="Filter invoices"
          value={filter}
          onChange={setFilter}
          options={[
            { id: 'all', label: 'All', count: invoices.length },
            { id: 'draft', label: 'Drafts', count: count('draft') },
            { id: 'unpaid', label: 'Unpaid', count: count('unpaid') },
            { id: 'overdue', label: 'Overdue', count: count('overdue') },
            { id: 'paid', label: 'Paid', count: count('paid') },
          ]}
        />
        <span className="wk-spacer" />
        <button className="wk-btn primary" onClick={() => biz.open({ kind: 'invoice', id: null })}>
          <Plus size={14} />
          New invoice
        </button>
      </div>
      <ErrorNote error={error || exporting.error} />

      {data.length === 0 ? (
        <EmptyState
          title="No invoices yet"
          text="Create an invoice for a client: add line items with quantities, prices and tax, and Jape adds it all up. Export a PDF to send, then mark it paid when the money arrives. Jape never sends invoices or takes payments for you."
          action={
            <button className="wk-btn primary" onClick={() => biz.open({ kind: 'invoice', id: null })}>
              Create your first invoice
            </button>
          }
        />
      ) : shown.length === 0 ? (
        <EmptyState
          title="No matching invoices"
          text="Try a different search or filter."
          action={
            <button
              className="wk-btn small"
              onClick={() => {
                setFilter('all');
                setQuery('');
              }}
            >
              Show all invoices
            </button>
          }
        />
      ) : (
        <div className="wk-card biz-table-card">
          <table className="wk-table">
            <thead>
              <tr>
                <th>Number</th>
                <th>Client</th>
                <th>Issued</th>
                <th>Due</th>
                <th>Status</th>
                <th className="num">Total</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {shown.map(({ inv, status }) => (
                <tr key={inv.id} className={`clickable ${status === 'overdue' ? 'biz-row-alert' : ''}`} onClick={() => biz.open({ kind: 'invoice', id: inv.id })}>
                  <td>
                    <strong>{inv.number}</strong>
                  </td>
                  <td>
                    {inv.clientName}
                    {inv.projectName && <div className="wk-muted wk-small">{inv.projectName}</div>}
                  </td>
                  <td className="wk-small">{formatDay(inv.issueDate)}</td>
                  <td className={`wk-small ${status === 'overdue' ? 'biz-text-red' : ''}`}>{formatDay(inv.dueDate)}</td>
                  <td>
                    <InvoiceStatusBadge status={status} />
                    {inv.status === 'paid' && inv.paidDate && <div className="wk-muted wk-small">{formatDay(inv.paidDate)}</div>}
                  </td>
                  <td className="num">
                    <strong>{formatMoney(inv.total, inv.currency)}</strong>
                  </td>
                  <td className="num">
                    <button
                      className="wk-btn small ghost"
                      disabled={!!exporting.busy}
                      onClick={(e) => {
                        e.stopPropagation();
                        exportPdf(inv);
                      }}
                      title="Export as PDF"
                    >
                      {exporting.busy === `export:${inv.id}` ? <Spinner /> : 'PDF'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
