import { Plus, Check } from 'lucide-react';
import { Card, EmptyState, ErrorNote, Spinner, useAsync } from '../components';
import { relativeDay, formatDay } from '../../business/dates';
import { displayStatus } from '../../business/invoice-math';
import { formatMoney } from '../../business/money';
import { formatDuration } from '../../business/time-math';
import type { DueItem } from '../../business/types';
import { api } from './api';
import { TimerPill } from './TimerPill';
import { ColorDot, InvoiceStatusBadge, moneyList, plural, useBiz } from './shared';

const KIND_LABEL: Record<DueItem['kind'], string> = { task: 'Task', deadline: 'Deadline', followup: 'Follow-up', invoice: 'Invoice', proposal: 'Proposal' };

export function QuickActions() {
  const biz = useBiz();
  return (
    <div className="wk-actions">
      <button className="wk-btn small" onClick={() => biz.open({ kind: 'client', id: null })}>
        <Plus size={14} />
        Client
      </button>
      <button className="wk-btn small" onClick={() => biz.open({ kind: 'project', id: null })}>
        <Plus size={14} />
        Project
      </button>
      <button className="wk-btn small" onClick={() => biz.open({ kind: 'task', id: null })}>
        <Plus size={14} />
        Task
      </button>
      <button className="wk-btn small" onClick={() => biz.goTab('time')}>
        <Plus size={14} />
        Time
      </button>
      <button className="wk-btn small" onClick={() => biz.open({ kind: 'proposal', id: null })}>
        <Plus size={14} />
        Proposal
      </button>
      <button className="wk-btn small primary" onClick={() => biz.open({ kind: 'invoice', id: null })}>
        <Plus size={14} />
        Invoice
      </button>
    </div>
  );
}

function Welcome({ hasCompany }: { hasCompany: boolean }) {
  const biz = useBiz();
  const steps = [
    { done: hasCompany, title: 'Add your business details', text: 'Your name, address and tax ID go on every invoice. You can also set the invoice number prefix and default currency.', action: () => biz.goTab('company'), label: 'Business details' },
    { done: false, title: 'Add your first client', text: 'Keep contact details, follow-up dates and a log of calls, emails and meetings.', action: () => biz.open({ kind: 'client', id: null }), label: 'Add a client' },
    { done: false, title: 'Start a project', text: 'Give it a deadline, a budget and useful links, then break it into tasks.', action: () => biz.open({ kind: 'project', id: null }), label: 'New project' },
    { done: false, title: 'Send an invoice', text: 'Line items, tax and discounts are added up for you. Export a PDF and mark it paid when the money arrives.', action: () => biz.open({ kind: 'invoice', id: null }), label: 'New invoice' },
  ];
  return (
    <Card title="Welcome to your business workspace" className="biz-welcome">
      <p className="wk-muted biz-lead">Run your freelance or small-business admin right inside Jape. Everything is stored locally on this computer — nothing is sent anywhere. Here's a good way to start:</p>
      <ol className="biz-steps">
        {steps.map((s, i) => (
          <li key={s.title} className={s.done ? 'done' : ''}>
            <span className="biz-step-num">{s.done ? <Check size={14} strokeWidth={2.4} /> : i + 1}</span>
            <div>
              <strong>{s.title}</strong>
              <p className="wk-muted">{s.text}</p>
            </div>
            <button className={`wk-btn small ${i === (hasCompany ? 1 : 0) ? 'primary' : ''}`} onClick={s.action}>
              {s.done ? 'Edit' : s.label}
            </button>
          </li>
        ))}
      </ol>
    </Card>
  );
}

export function OverviewTab() {
  const biz = useBiz();
  const { data, error, loading, reload } = useAsync(() => api.overview(), [biz.version]);

  if (!data) {
    return loading ? (
      <Spinner label="Loading your business…" />
    ) : (
      <div className="wk-stack">
        <ErrorNote error={error} />
        <button className="wk-btn" onClick={reload}>
          Try again
        </button>
      </div>
    );
  }
  if (data.isNew) return <Welcome hasCompany={data.hasCompany} />;

  const { counts, today } = data;
  const openItem = (item: DueItem) => {
    if (item.kind === 'task') biz.open({ kind: 'task', id: item.id });
    else if (item.kind === 'deadline') biz.open({ kind: 'project', id: item.id });
    else if (item.kind === 'followup') biz.open({ kind: 'client', id: item.id });
    else if (item.kind === 'proposal') biz.open({ kind: 'proposal', id: item.id });
    else biz.open({ kind: 'invoice', id: item.id });
  };

  return (
    <div className="wk-stack">
      <ErrorNote error={error} />
      <div className="wk-row">
        <span className="wk-muted wk-small">Quick add</span>
        <QuickActions />
        <span className="wk-spacer" />
        {/* The live indicator follows the workspace's timer state; the overview's copy can lag a reload. */}
        {biz.timer && <TimerPill />}
      </div>
      {!data.hasCompany && (
        <div className="wk-note biz-note-row">
          <span>Add your business details so your invoices show who they're from.</span>
          <button className="wk-btn small" onClick={() => biz.goTab('company')}>
            Business details
          </button>
        </div>
      )}

      <div className="biz-stats">
        <button className="wk-stat biz-stat-btn" onClick={() => biz.goTab('clients')}>
          <span>Active clients</span>
          <strong>{counts.activeClients}</strong>
          <small className="wk-muted">
            {plural(counts.clients, 'client')} in total{counts.leads ? ` · ${plural(counts.leads, 'lead')}` : ''}
          </small>
        </button>
        <button className="wk-stat biz-stat-btn" onClick={() => biz.goTab('projects')}>
          <span>Active projects</span>
          <strong>{counts.activeProjects}</strong>
          <small className="wk-muted">{plural(counts.projects, 'project')} in total</small>
        </button>
        <button className="wk-stat biz-stat-btn" onClick={() => biz.goTab('tasks')}>
          <span>Open tasks</span>
          <strong>{counts.openTasks}</strong>
          <small className={counts.overdueTasks ? 'biz-text-red' : 'wk-muted'}>{counts.overdueTasks ? `${counts.overdueTasks} overdue` : 'None overdue'}</small>
        </button>
        <button className="wk-stat biz-stat-btn" onClick={() => biz.goTab('invoices')}>
          <span>Outstanding</span>
          <strong className="biz-money-stat">{moneyList(data.outstanding)}</strong>
          <small className="wk-muted">{data.paidThisMonth.length ? `Paid this month: ${moneyList(data.paidThisMonth)}` : 'Sent and not yet paid'}</small>
        </button>
        <button className={`wk-stat biz-stat-btn ${counts.overdueInvoices ? 'biz-stat-alert' : ''}`} onClick={() => biz.goTab('invoices')}>
          <span>Overdue invoices</span>
          <strong>{counts.overdueInvoices}</strong>
          <small className={counts.overdueInvoices ? 'biz-text-red' : 'wk-muted'}>{counts.overdueInvoices ? moneyList(data.overdue) : 'All caught up'}</small>
        </button>
      </div>

      <div className="biz-stats four">
        <button className="wk-stat biz-stat-btn" onClick={() => biz.goTab('time')}>
          <span>Hours this week</span>
          <strong>{formatDuration(data.time.weekSeconds)}</strong>
          <small className="wk-muted">{biz.timer ? 'Timer running now' : 'Monday to Sunday'}</small>
        </button>
        <button className="wk-stat biz-stat-btn" onClick={() => biz.goTab('time')}>
          <span>Unbilled time</span>
          <strong className="biz-money-stat">{moneyList(data.time.unbilled)}</strong>
          <small className="wk-muted">{data.time.unbilledSeconds ? `${formatDuration(data.time.unbilledSeconds)} billable, not invoiced` : 'Everything billable is invoiced'}</small>
        </button>
        <button className="wk-stat biz-stat-btn" onClick={() => biz.goTab('proposals')}>
          <span>Open proposals</span>
          <strong className="biz-money-stat">{moneyList(data.proposals.open)}</strong>
          <small className="wk-muted">
            {plural(data.proposals.openCount, 'awaiting an answer', 'awaiting an answer')}
            {data.proposals.drafts ? ` · ${plural(data.proposals.drafts, 'draft')}` : ''}
          </small>
        </button>
        <button className={`wk-stat biz-stat-btn ${data.proposals.expiringSoon ? 'biz-stat-warn' : ''}`} onClick={() => biz.goTab('proposals')}>
          <span>Expiring soon</span>
          <strong>{data.proposals.expiringSoon}</strong>
          <small className={data.proposals.acceptedNotInvoiced ? 'biz-text-amber' : 'wk-muted'}>
            {data.proposals.acceptedNotInvoiced ? `${plural(data.proposals.acceptedNotInvoiced, 'accepted proposal')} to invoice` : 'Valid-until in the next 7 days'}
          </small>
        </button>
      </div>

      <div className="wk-grid two">
        <Card title="Due soon" actions={<span className="wk-muted wk-small">Next 7 days and overdue</span>}>
          {data.dueSoon.length === 0 ? (
            <p className="wk-muted biz-quiet">Nothing due in the next week. Tasks, deadlines, follow-ups, invoice due dates and proposal expiry dates show up here.</p>
          ) : (
            <ul className="biz-due">
              {data.dueSoon.map((item) => (
                <li key={`${item.kind}:${item.id}`}>
                  <button onClick={() => openItem(item)}>
                    <ColorDot color={item.color} />
                    <span className="biz-due-main">
                      <strong>{item.title}</strong>
                      <small className="wk-muted">
                        {KIND_LABEL[item.kind]}
                        {item.subtitle && item.subtitle !== KIND_LABEL[item.kind] ? ` · ${item.subtitle}` : ''}
                      </small>
                    </span>
                    <span className={`wk-badge ${item.overdue ? 'red' : item.date === today ? 'amber' : ''}`} title={formatDay(item.date)}>
                      {item.overdue ? `Overdue · ${relativeDay(item.date, today)}` : relativeDay(item.date, today)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card
          title="Recent invoices"
          actions={
            <button className="wk-btn small ghost" onClick={() => biz.goTab('invoices')}>
              All invoices
            </button>
          }
        >
          {data.recentInvoices.length === 0 ? (
            <EmptyState
              title="No invoices yet"
              text="Create an invoice for a client; it gets the next number automatically."
              action={
                <button className="wk-btn small primary" onClick={() => biz.open({ kind: 'invoice', id: null })}>
                  New invoice
                </button>
              }
            />
          ) : (
            <table className="wk-table">
              <tbody>
                {data.recentInvoices.map((inv) => (
                  <tr key={inv.id} className="clickable" onClick={() => biz.open({ kind: 'invoice', id: inv.id })}>
                    <td>
                      <strong>{inv.number}</strong>
                      <div className="wk-muted wk-small">{inv.clientName}</div>
                    </td>
                    <td>
                      <InvoiceStatusBadge status={displayStatus(inv, today)} />
                    </td>
                    <td className="num">{formatMoney(inv.total, inv.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
    </div>
  );
}
