import { useEffect, useMemo, useState } from 'react';
import { browser } from '../bridge';
import { EmptyState, ErrorNote, Field, Modal, Spinner, useAsync } from '../components';
import { formatDay } from '../../business/dates';
import { computeTotals } from '../../business/invoice-math';
import { formatMoney } from '../../business/money';
import { sumByCurrency } from '../../business/overview';
import { entryLabel, formatDuration, invoiceQuantity, ROUNDING_MINUTES, timeAmount, timeInvoiceItems } from '../../business/time-math';
import type { TimeEntryRow, TimeGrouping } from '../../business/types';
import { api } from './api';
import { LoadError } from './ClientsTab';
import { moneyList, plural, Segmented, useAction, useBiz } from './shared';

interface ClientTime {
  clientId: number;
  clientName: string;
  entries: TimeEntryRow[];
  seconds: number;
}

/** Picks unbilled billable time for one client and turns it into a draft invoice. */
export function BillTimeModal({ onClose, clientId: initialClient }: { onClose: () => void; clientId?: number | null }) {
  const biz = useBiz();
  const unbilled = useAsync(() => api.unbilledTime(), []);
  const [clientId, setClientId] = useState<number | null>(initialClient ?? null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [groupBy, setGroupBy] = useState<TimeGrouping>('project');
  const [roundTo, setRoundTo] = useState(0);
  const [tax, setTax] = useState('');
  const act = useAction();

  const { clients, orphans } = useMemo(() => {
    const map = new Map<number, ClientTime>();
    const orphans: TimeEntryRow[] = [];
    for (const e of unbilled.data ?? []) {
      if (e.clientId == null) {
        orphans.push(e);
        continue;
      }
      const c = map.get(e.clientId) ?? { clientId: e.clientId, clientName: e.clientName ?? 'Client', entries: [], seconds: 0 };
      c.entries.push(e);
      c.seconds += e.seconds;
      map.set(e.clientId, c);
    }
    return { clients: [...map.values()].sort((a, b) => a.clientName.localeCompare(b.clientName, undefined, { sensitivity: 'base' })), orphans };
  }, [unbilled.data]);

  const client = clients.find((c) => c.clientId === clientId) ?? null;
  // Pick the first client with time, and select all of a client's time when switching to it.
  useEffect(() => {
    if (!unbilled.data) return;
    const next = client ?? clients[0] ?? null;
    if (next && next.clientId !== clientId) setClientId(next.clientId);
    setSelected(new Set((next?.entries ?? []).map((e) => e.id)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unbilled.data, clientId]);

  const chosen = (client?.entries ?? []).filter((e) => selected.has(e.id));
  const currencies = [...new Set(chosen.map((e) => e.currency))];
  const taxRate = tax.trim() ? Number(tax.replace('%', '').replace(',', '.')) : 0;
  const taxOk = Number.isFinite(taxRate) && taxRate >= 0 && taxRate <= 100 && Math.round(taxRate * 1000) === taxRate * 1000;
  const tooMany = groupBy === 'entry' && chosen.length > 100;
  const items = chosen.length && currencies.length === 1 && taxOk ? timeInvoiceItems(chosen, { groupBy, roundTo, taxRate }) : [];
  const totals = computeTotals(items, 'none', 0);
  const currency = currencies[0] ?? biz.company.defaultCurrency;
  const zeroRate = chosen.some((e) => e.hourlyRate === 0);
  const problem = !chosen.length
    ? 'Select at least one entry.'
    : currencies.length > 1
      ? `The selected time is in different currencies (${currencies.join(', ')}). Select one currency at a time.`
      : !taxOk
        ? 'Tax must be a percentage between 0 and 100.'
        : tooMany
          ? 'An invoice can have at most 100 lines. Choose "One line per project" or select fewer entries.'
          : null;

  const toggle = (id: number, on: boolean) =>
    setSelected((s) => {
      const next = new Set(s);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const create = async () => {
    if (!client || problem) return;
    const res = await act.run('create', () => api.timeToInvoice({ clientId: client.clientId, entryIds: chosen.map((e) => e.id), groupBy, roundTo, taxRate }));
    if (!res.ok) return;
    browser().toast(`Created draft ${res.value.number} from ${plural(chosen.length, 'time entry', 'time entries')}`);
    biz.changed();
    onClose();
    biz.open({ kind: 'invoice', id: res.value.id });
  };

  const footer = (
    <>
      <span className="wk-muted wk-small biz-grow">Creates a draft invoice. Nothing is sent.</span>
      <button className="wk-btn" onClick={onClose} disabled={!!act.busy}>
        Cancel
      </button>
      {client && (
        <button className="wk-btn primary" onClick={create} disabled={!!act.busy || !!problem}>
          {act.busy ? <Spinner /> : 'Create draft invoice'}
        </button>
      )}
    </>
  );

  let body;
  if (!unbilled.data) {
    body = unbilled.loading ? <Spinner label="Loading unbilled time…" /> : <LoadError error={unbilled.error} retry={unbilled.reload} />;
  } else if (!clients.length) {
    body = (
      <EmptyState
        title="No time to bill"
        text={
          orphans.length
            ? `You have ${formatDuration(orphans.reduce((a, e) => a + e.seconds, 0))} of billable time, but it isn't on a project with a client. Edit those entries and pick a client's project to bill them.`
            : 'Billable time that isn’t on an invoice yet shows up here. Track time on a project that belongs to a client, then come back.'
        }
      />
    );
  } else {
    const allOn = !!client && client.entries.every((e) => selected.has(e.id));
    body = (
      <div className="wk-stack">
        <div className="wk-grid three">
          <Field label="Client">
            <select className="wk-select" value={clientId ?? ''} onChange={(e) => setClientId(Number(e.target.value))}>
              {clients.map((c) => (
                <option key={c.clientId} value={c.clientId}>
                  {c.clientName} · {formatDuration(c.seconds)} unbilled
                </option>
              ))}
            </select>
          </Field>
          <Field label="Round each entry up to">
            <select className="wk-select" value={roundTo} onChange={(e) => setRoundTo(Number(e.target.value))}>
              {ROUNDING_MINUTES.map((m) => (
                <option key={m} value={m}>
                  {m === 0 ? 'No rounding (exact)' : m === 60 ? '1 hour' : `${m} minutes`}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Tax %" hint="Applied to every line">
            <input className="wk-input" inputMode="decimal" placeholder="0" value={tax} onChange={(e) => setTax(e.target.value)} />
          </Field>
        </div>
        <div className="wk-row">
          <span className="wk-label">Invoice lines</span>
          <Segmented
            label="Invoice lines"
            value={groupBy}
            onChange={setGroupBy}
            options={[
              { id: 'project', label: 'One per project' },
              { id: 'entry', label: 'One per entry' },
            ]}
          />
        </div>

        {client && (
          <div className="wk-card biz-table-card biz-bill-list">
            <table className="wk-table">
              <thead>
                <tr>
                  <th className="biz-check-col">
                    <input type="checkbox" checked={allOn} onChange={(e) => setSelected(new Set(e.target.checked ? client.entries.map((x) => x.id) : []))} aria-label="Select all" />
                  </th>
                  <th>Date</th>
                  <th>Work</th>
                  <th className="num">Hours</th>
                  <th className="num">Amount</th>
                </tr>
              </thead>
              <tbody>
                {client.entries.map((e) => (
                  <tr key={e.id} className="clickable" onClick={() => toggle(e.id, !selected.has(e.id))}>
                    <td className="biz-check-col">
                      <input type="checkbox" checked={selected.has(e.id)} onChange={(ev) => toggle(e.id, ev.target.checked)} onClick={(ev) => ev.stopPropagation()} aria-label={`Bill ${entryLabel(e)}`} />
                    </td>
                    <td className="wk-small biz-nw">{formatDay(e.date)}</td>
                    <td>
                      <span className="biz-ellipsis biz-bill-what">{entryLabel(e)}</span>
                    </td>
                    <td className="num">{invoiceQuantity(e.seconds)}</td>
                    <td className="num">
                      {formatMoney(timeAmount(e.seconds, e.hourlyRate), e.currency)}
                      {e.hourlyRate === 0 && <div className="biz-text-amber wk-small">No rate</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {items.length > 0 && (
          <div className="wk-card">
            <div className="wk-card-head">
              <h2>Invoice preview</h2>
              <span className="wk-muted wk-small">{moneyList(sumByCurrency(chosen.map((e) => ({ currency: e.currency, amount: timeAmount(e.seconds, e.hourlyRate) }))))} before rounding</span>
            </div>
            <table className="wk-table">
              <thead>
                <tr>
                  <th>Line</th>
                  <th className="num">Hours</th>
                  <th className="num">Rate</th>
                  <th className="num">Amount</th>
                </tr>
              </thead>
              <tbody>
                {items.map((it, i) => (
                  <tr key={i}>
                    <td>{it.description}</td>
                    <td className="num">{it.quantity}</td>
                    <td className="num">{formatMoney(it.unitPrice, currency)}</td>
                    <td className="num">{formatMoney(totals.lines[i], currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="wk-row end biz-bill-total">
              {totals.tax > 0 && <span className="wk-muted">Tax {formatMoney(totals.tax, currency)} ·</span>}
              <strong>Total {formatMoney(totals.total, currency)}</strong>
            </div>
          </div>
        )}
        {zeroRate && <div className="wk-note">Some selected entries have no hourly rate, so they add hours but no money. Set a rate on the entry or its project first if that's not intended.</div>}
        {problem && chosen.length > 0 && <div className="wk-error">{problem}</div>}
        {orphans.length > 0 && <p className="wk-muted wk-small">{formatDuration(orphans.reduce((a, e) => a + e.seconds, 0))} of billable time isn't on a client's project and can't be billed until it is.</p>}
        <ErrorNote error={act.error} />
      </div>
    );
  }

  return (
    <Modal title="Bill time" onClose={act.busy ? () => {} : onClose} wide footer={footer}>
      {body}
    </Modal>
  );
}
