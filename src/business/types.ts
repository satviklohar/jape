// Shapes shared by the Business stores, IPC handlers and the React workspace.
// This file (and money.ts, dates.ts, invoice-math.ts) must stay free of Node/Electron imports:
// the renderer bundles it too.

export const CLIENT_STATUSES = ['lead', 'active', 'past'] as const;
export type ClientStatus = (typeof CLIENT_STATUSES)[number];

export const LOG_KINDS = ['call', 'email', 'meeting', 'note'] as const;
export type LogKind = (typeof LOG_KINDS)[number];

export const PROJECT_STATUSES = ['planning', 'active', 'on_hold', 'done'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const PRIORITIES = ['low', 'normal', 'high'] as const;
export type Priority = (typeof PRIORITIES)[number];

export const INVOICE_STATUSES = ['draft', 'sent', 'paid'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];
/** What the UI shows: a sent invoice past its due date is "overdue". */
export type InvoiceDisplayStatus = InvoiceStatus | 'overdue';

export const DISCOUNT_TYPES = ['none', 'percent', 'amount'] as const;
export type DiscountType = (typeof DISCOUNT_TYPES)[number];

export const PROPOSAL_STATUSES = ['draft', 'sent', 'accepted', 'declined'] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];
/** What the UI shows: a draft or sent proposal past its valid-until date is "expired". */
export type ProposalDisplayStatus = ProposalStatus | 'expired';

export const PROJECT_COLORS = ['#6366f1', '#0ea5e9', '#14b8a6', '#22c55e', '#eab308', '#f97316', '#ef4444', '#ec4899', '#a855f7', '#64748b'] as const;

export interface Client {
  id: number;
  name: string;
  company: string;
  email: string;
  phone: string;
  website: string;
  status: ClientStatus;
  /** YYYY-MM-DD or null */
  followUp: string | null;
  notes: string;
  createdAt: number;
  updatedAt: number;
}

export interface ClientRow extends Client {
  /** Date of the newest communication-log entry. */
  lastContact: string | null;
  projectCount: number;
  invoiceCount: number;
}

export interface ClientLogEntry {
  id: number;
  clientId: number;
  date: string;
  kind: LogKind;
  text: string;
  createdAt: number;
}

export interface ProjectLink {
  label: string;
  url: string;
}

export interface Project {
  id: number;
  name: string;
  clientId: number | null;
  description: string;
  color: string;
  status: ProjectStatus;
  startDate: string | null;
  deadline: string | null;
  /** Minor units (cents) in `currency`, or null when no budget is set. */
  budget: number | null;
  currency: string;
  /** Default hourly rate for time on this project, minor units in `currency`; null = use the company rate. */
  hourlyRate: number | null;
  links: ProjectLink[];
  notes: string;
  createdAt: number;
  updatedAt: number;
}

export interface ProjectRow extends Project {
  clientName: string | null;
  openTasks: number;
  totalTasks: number;
  invoiceCount: number;
  /** Seconds of finished time entries on this project, and how many of those are billable and not yet invoiced. */
  trackedSeconds: number;
  unbilledSeconds: number;
}

export interface Task {
  id: number;
  title: string;
  projectId: number | null;
  dueDate: string | null;
  priority: Priority;
  done: boolean;
  doneAt: number | null;
  createdAt: number;
}

export interface TaskRow extends Task {
  projectName: string | null;
  projectColor: string | null;
}

export interface InvoiceItem {
  description: string;
  /** Up to 3 decimal places, e.g. 1.5 hours. */
  quantity: number;
  /** Minor units (cents). */
  unitPrice: number;
  /** Percent with up to 3 decimal places, e.g. 7.5. */
  taxRate: number;
}

export interface Invoice {
  id: number;
  number: string;
  clientId: number;
  projectId: number | null;
  issueDate: string;
  dueDate: string;
  currency: string;
  items: InvoiceItem[];
  discountType: DiscountType;
  /** Percent (e.g. 10) when discountType is 'percent'; minor units when 'amount'; 0 for 'none'. */
  discountValue: number;
  notes: string;
  terms: string;
  status: InvoiceStatus;
  sentDate: string | null;
  paidDate: string | null;
  /** Derived from the items on every save, all in minor units. */
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  createdAt: number;
  updatedAt: number;
}

export interface InvoiceRow extends Invoice {
  clientName: string;
  projectName: string | null;
  /** Time entries billed on this invoice (they go back to unbilled if it's deleted). */
  timeEntryCount: number;
  /** The proposal this invoice was converted from, if any. */
  proposalId: number | null;
  proposalNumber: string | null;
}

// ---------- time tracking ----------

export interface TimeEntry {
  id: number;
  projectId: number | null;
  taskId: number | null;
  description: string;
  /** Local day the entry belongs to (the day it started), YYYY-MM-DD. */
  date: string;
  /** ms since the epoch; null for entries recorded as a plain duration. */
  startAt: number | null;
  /** ms since the epoch; null while running or for duration-only entries. */
  endAt: number | null;
  /** Length in whole seconds (0 while the timer runs: use startAt and the clock). */
  seconds: number;
  running: boolean;
  billable: boolean;
  /** Minor units per hour in `currency`. */
  hourlyRate: number;
  currency: string;
  /** Set once the entry has been billed on an invoice. */
  invoiceId: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface TimeEntryRow extends TimeEntry {
  projectName: string | null;
  projectColor: string | null;
  clientId: number | null;
  clientName: string | null;
  taskTitle: string | null;
  invoiceNumber: string | null;
}

export type TimeGrouping = 'project' | 'entry';

// ---------- proposals ----------

export interface ProposalSection {
  heading: string;
  body: string;
}

export interface Proposal {
  id: number;
  number: string;
  clientId: number;
  projectId: number | null;
  title: string;
  issueDate: string;
  validUntil: string;
  currency: string;
  sections: ProposalSection[];
  items: InvoiceItem[];
  discountType: DiscountType;
  discountValue: number;
  status: ProposalStatus;
  sentDate: string | null;
  /** When it was accepted or declined. */
  decidedDate: string | null;
  /** The invoice it was converted into, if any. */
  invoiceId: number | null;
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  createdAt: number;
  updatedAt: number;
}

export interface ProposalRow extends Proposal {
  clientName: string;
  projectName: string | null;
  invoiceNumber: string | null;
}

export interface Company {
  name: string;
  address: string;
  email: string;
  phone: string;
  website: string;
  taxId: string;
  invoicePrefix: string;
  defaultCurrency: string;
  /** Days between issue date and due date for new invoices. */
  defaultDueDays: number;
  paymentTerms: string;
  proposalPrefix: string;
  /** Days a new proposal stays valid. */
  defaultValidDays: number;
  /** Minor units per hour in `defaultCurrency`, used when a project has no rate of its own. */
  defaultHourlyRate: number;
}

/** Business details before the user has entered any. */
export const DEFAULT_COMPANY: Company = {
  name: '',
  address: '',
  email: '',
  phone: '',
  website: '',
  taxId: '',
  invoicePrefix: 'INV-',
  defaultCurrency: 'USD',
  defaultDueDays: 14,
  paymentTerms: '',
  proposalPrefix: 'QUO-',
  defaultValidDays: 30,
  defaultHourlyRate: 0,
};

export interface MoneyAmount {
  currency: string;
  amount: number;
  count: number;
}

export interface DueItem {
  kind: 'task' | 'deadline' | 'followup' | 'invoice' | 'proposal';
  id: number;
  title: string;
  subtitle: string;
  date: string;
  overdue: boolean;
  color: string | null;
}

export interface Overview {
  today: string;
  isNew: boolean;
  hasCompany: boolean;
  counts: {
    clients: number;
    activeClients: number;
    leads: number;
    projects: number;
    activeProjects: number;
    openTasks: number;
    overdueTasks: number;
    invoices: number;
    draftInvoices: number;
    overdueInvoices: number;
  };
  /** Unpaid sent invoices (overdue included), per currency. */
  outstanding: MoneyAmount[];
  overdue: MoneyAmount[];
  paidThisMonth: MoneyAmount[];
  dueSoon: DueItem[];
  recentInvoices: InvoiceRow[];
  /** The running timer, if any. */
  timer: TimeEntryRow | null;
  time: {
    /** Finished time this week (Monday–Sunday). */
    weekSeconds: number;
    /** Billable time not yet on an invoice, and what it's worth per currency. */
    unbilledSeconds: number;
    unbilled: MoneyAmount[];
  };
  proposals: {
    /** Sent, still-valid proposals awaiting an answer, per currency. */
    open: MoneyAmount[];
    openCount: number;
    /** Open proposals (draft or sent) whose valid-until date is within the next week. */
    expiringSoon: number;
    drafts: number;
    acceptedNotInvoiced: number;
  };
}

export interface ProjectDetail {
  project: ProjectRow;
  tasks: TaskRow[];
  invoices: InvoiceRow[];
  proposals: ProposalRow[];
}

export interface ClientDetail {
  client: ClientRow;
  log: ClientLogEntry[];
  projects: ProjectRow[];
  invoices: InvoiceRow[];
  proposals: ProposalRow[];
}

export type ExportResult = { cancelled: true } | { cancelled: false; path: string };
