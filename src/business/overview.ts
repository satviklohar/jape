// The Overview tab's numbers, computed from the full lists. Pure so it's easy to test.

import { addDays, monthOf } from './dates';
import { displayStatus } from './invoice-math';
import { isOpenProposal } from './proposal-math';
import type { ClientRow, DueItem, InvoiceRow, MoneyAmount, Overview, ProjectRow, ProposalRow, TaskRow, TimeEntryRow } from './types';

export const DUE_SOON_DAYS = 7;
export const DUE_SOON_LIMIT = 15;
export const RECENT_INVOICES = 5;

/** Sums amounts per currency, largest first. */
export function sumByCurrency(rows: { currency: string; amount: number }[]): MoneyAmount[] {
  const map = new Map<string, MoneyAmount>();
  for (const r of rows) {
    const m = map.get(r.currency) ?? { currency: r.currency, amount: 0, count: 0 };
    m.amount += r.amount;
    m.count++;
    map.set(r.currency, m);
  }
  return [...map.values()].sort((a, b) => b.amount - a.amount || a.currency.localeCompare(b.currency));
}

export function buildOverview(data: {
  clients: ClientRow[];
  projects: ProjectRow[];
  tasks: TaskRow[];
  invoices: InvoiceRow[];
  proposals?: ProposalRow[];
  timer?: TimeEntryRow | null;
  time?: Overview['time'];
  hasCompany: boolean;
  today: string;
}): Overview {
  const { clients, projects, tasks, invoices, today } = data;
  const proposals = data.proposals ?? [];
  const openProposals = proposals.filter((p) => isOpenProposal(p, today));
  const horizon = addDays(today, DUE_SOON_DAYS);
  const openTasks = tasks.filter((t) => !t.done);
  const unpaid = invoices.filter((i) => i.status === 'sent');
  const overdueInvoices = unpaid.filter((i) => displayStatus(i, today) === 'overdue');

  const dueSoon: DueItem[] = [];
  for (const t of openTasks) {
    if (t.dueDate && t.dueDate <= horizon) {
      dueSoon.push({ kind: 'task', id: t.id, title: t.title, subtitle: t.projectName ?? 'Task', date: t.dueDate, overdue: t.dueDate < today, color: t.projectColor });
    }
  }
  for (const p of projects) {
    if (p.status !== 'done' && p.deadline && p.deadline <= horizon) {
      dueSoon.push({ kind: 'deadline', id: p.id, title: p.name, subtitle: p.clientName ? `Deadline · ${p.clientName}` : 'Project deadline', date: p.deadline, overdue: p.deadline < today, color: p.color });
    }
  }
  for (const c of clients) {
    if (c.followUp && c.followUp <= horizon) {
      dueSoon.push({ kind: 'followup', id: c.id, title: `Follow up with ${c.name}`, subtitle: c.company || 'Client', date: c.followUp, overdue: c.followUp < today, color: null });
    }
  }
  for (const i of unpaid) {
    if (i.dueDate <= horizon) {
      dueSoon.push({ kind: 'invoice', id: i.id, title: `${i.number} payment due`, subtitle: i.clientName, date: i.dueDate, overdue: i.dueDate < today, color: null });
    }
  }
  for (const p of openProposals) {
    if (p.validUntil <= horizon) {
      dueSoon.push({ kind: 'proposal', id: p.id, title: `${p.number} valid until`, subtitle: `${p.title} · ${p.clientName}`, date: p.validUntil, overdue: false, color: null });
    }
  }
  dueSoon.sort((a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind) || a.id - b.id);

  const recentInvoices = [...invoices]
    .sort((a, b) => b.issueDate.localeCompare(a.issueDate) || b.createdAt - a.createdAt || b.id - a.id)
    .slice(0, RECENT_INVOICES);

  const month = monthOf(today);
  return {
    today,
    isNew: !clients.length && !projects.length && !tasks.length && !invoices.length && !proposals.length && !data.timer && !data.time?.weekSeconds && !data.time?.unbilledSeconds,
    hasCompany: data.hasCompany,
    counts: {
      clients: clients.length,
      activeClients: clients.filter((c) => c.status === 'active').length,
      leads: clients.filter((c) => c.status === 'lead').length,
      projects: projects.length,
      activeProjects: projects.filter((p) => p.status === 'active').length,
      openTasks: openTasks.length,
      overdueTasks: openTasks.filter((t) => t.dueDate && t.dueDate < today).length,
      invoices: invoices.length,
      draftInvoices: invoices.filter((i) => i.status === 'draft').length,
      overdueInvoices: overdueInvoices.length,
    },
    outstanding: sumByCurrency(unpaid.map((i) => ({ currency: i.currency, amount: i.total }))),
    overdue: sumByCurrency(overdueInvoices.map((i) => ({ currency: i.currency, amount: i.total }))),
    paidThisMonth: sumByCurrency(invoices.filter((i) => i.status === 'paid' && i.paidDate && monthOf(i.paidDate) === month).map((i) => ({ currency: i.currency, amount: i.total }))),
    dueSoon: dueSoon.slice(0, DUE_SOON_LIMIT),
    recentInvoices,
    timer: data.timer ?? null,
    time: data.time ?? { weekSeconds: 0, unbilledSeconds: 0, unbilled: [] },
    proposals: {
      open: sumByCurrency(openProposals.filter((p) => p.status === 'sent').map((p) => ({ currency: p.currency, amount: p.total }))),
      openCount: openProposals.filter((p) => p.status === 'sent').length,
      expiringSoon: openProposals.filter((p) => p.validUntil <= horizon).length,
      drafts: openProposals.filter((p) => p.status === 'draft').length,
      acceptedNotInvoiced: proposals.filter((p) => p.status === 'accepted' && p.invoiceId == null).length,
    },
  };
}
