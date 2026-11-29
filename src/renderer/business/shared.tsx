import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { Modal, ErrorNote, Spinner } from '../components';
import { daysBetween, formatDay, relativeDay } from '../../business/dates';
import { formatMoney } from '../../business/money';
import type { ClientStatus, Company, InvoiceDisplayStatus, LogKind, MoneyAmount, Priority, ProjectStatus, ProposalDisplayStatus, TimeEntryRow } from '../../business/types';

// ---------- workspace-wide context ----------

export type TabId = 'overview' | 'clients' | 'projects' | 'tasks' | 'time' | 'invoices' | 'proposals' | 'company';

/** An editor modal. Editors stack, so a project can open one of its invoices and come back. */
export type Editor =
  | { kind: 'client'; id: number | null }
  | { kind: 'project'; id: number | null; clientId?: number | null }
  | { kind: 'task'; id: number | null; projectId?: number | null }
  | { kind: 'invoice'; id: number | null; clientId?: number | null; projectId?: number | null }
  | { kind: 'proposal'; id: number | null; clientId?: number | null; projectId?: number | null };

export interface BizApi {
  /** Bumps after every change so lists reload. */
  version: number;
  changed(): void;
  open(editor: Editor): void;
  /** Replaces the top editor (e.g. a new client becomes the saved client). */
  replace(editor: Editor): void;
  close(): void;
  goTab(tab: TabId): void;
  company: Company;
  companyLoaded: boolean;
  setCompany(company: Company): void;
  /** Shows the "Saved … Show in Finder" bar after a PDF export. */
  exported(path: string): void;
  /** The running timer (null when none, or before it has loaded). */
  timer: TimeEntryRow | null;
  /** Sets the timer after starting/stopping it; also bumps `version`. */
  setTimer(timer: TimeEntryRow | null): void;
}

export const BizContext = createContext<BizApi | null>(null);
export const useBiz = (): BizApi => {
  const ctx = useContext(BizContext);
  if (!ctx) throw new Error('useBiz outside BusinessWorkspace');
  return ctx;
};

// ---------- labels and badges ----------

export const CLIENT_STATUS_LABEL: Record<ClientStatus, string> = { lead: 'Lead', active: 'Active', past: 'Past' };
export const PROJECT_STATUS_LABEL: Record<ProjectStatus, string> = { planning: 'Planning', active: 'Active', on_hold: 'On hold', done: 'Done' };
export const PRIORITY_LABEL: Record<Priority, string> = { low: 'Low', normal: 'Normal', high: 'High' };
export const LOG_KIND_LABEL: Record<LogKind, string> = { call: 'Call', email: 'Email', meeting: 'Meeting', note: 'Note' };
export const INVOICE_STATUS_LABEL: Record<InvoiceDisplayStatus, string> = { draft: 'Draft', sent: 'Sent', overdue: 'Overdue', paid: 'Paid' };
export const PROPOSAL_STATUS_LABEL: Record<ProposalDisplayStatus, string> = { draft: 'Draft', sent: 'Sent', accepted: 'Accepted', declined: 'Declined', expired: 'Expired' };

const CLIENT_TONE: Record<ClientStatus, string> = { lead: 'blue', active: 'green', past: '' };
const PROJECT_TONE: Record<ProjectStatus, string> = { planning: 'blue', active: 'green', on_hold: 'amber', done: '' };
const INVOICE_TONE: Record<InvoiceDisplayStatus, string> = { draft: '', sent: 'blue', overdue: 'red', paid: 'green' };
const PRIORITY_TONE: Record<Priority, string> = { low: '', normal: 'blue', high: 'red' };
const PROPOSAL_TONE: Record<ProposalDisplayStatus, string> = { draft: '', sent: 'blue', accepted: 'green', declined: 'red', expired: 'amber' };

export const ClientStatusBadge = ({ status }: { status: ClientStatus }) => <span className={`wk-badge ${CLIENT_TONE[status]}`}>{CLIENT_STATUS_LABEL[status]}</span>;
export const ProjectStatusBadge = ({ status }: { status: ProjectStatus }) => <span className={`wk-badge ${PROJECT_TONE[status]}`}>{PROJECT_STATUS_LABEL[status]}</span>;
export const InvoiceStatusBadge = ({ status }: { status: InvoiceDisplayStatus }) => <span className={`wk-badge ${INVOICE_TONE[status]}`}>{INVOICE_STATUS_LABEL[status]}</span>;
export const ProposalStatusBadge = ({ status }: { status: ProposalDisplayStatus }) => <span className={`wk-badge ${PROPOSAL_TONE[status]}`}>{PROPOSAL_STATUS_LABEL[status]}</span>;
export const PriorityBadge = ({ priority }: { priority: Priority }) => <span className={`wk-badge ${PRIORITY_TONE[priority]}`}>{PRIORITY_LABEL[priority]}</span>;

/** A due date coloured by urgency: red when past, amber when today. */
export function DueDate({ date, today, quiet }: { date: string | null; today: string; quiet?: boolean }) {
  if (!date) return <span className="wk-muted">—</span>;
  const diff = daysBetween(today, date);
  const tone = quiet ? '' : diff < 0 ? 'red' : diff === 0 ? 'amber' : '';
  const label = relativeDay(date, today);
  if (!tone) return <span title={formatDay(date)}>{label}</span>;
  return (
    <span className={`wk-badge ${tone}`} title={formatDay(date)}>
      {diff < 0 ? `Overdue · ${label}` : label}
    </span>
  );
}

export const ColorDot = ({ color }: { color: string | null }) => <span className="biz-dot" style={{ background: color ?? 'var(--border)' }} aria-hidden="true" />;

/** '$1,200.00 · €300.00', or a dash when empty. */
export const moneyList = (amounts: MoneyAmount[]): string => (amounts.length ? amounts.map((a) => formatMoney(a.amount, a.currency)).join(' · ') : '—');

export const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

/** The current time, re-rendering every `ms` while `active` (for a ticking timer). */
export function useNow(active: boolean, ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [active, ms]);
  return now;
}

// ---------- small building blocks ----------

export function Segmented<T extends string>({ options, value, onChange, label }: { options: { id: T; label: string; count?: number }[]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div className="biz-seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} role="radio" aria-checked={o.id === value} className={o.id === value ? 'on' : ''} onClick={() => onChange(o.id)}>
          {o.label}
          {o.count != null && <span className="wk-count">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function ConfirmDialog({
  title,
  children,
  confirmLabel,
  onConfirm,
  onCancel,
  busy,
  error,
  danger = true,
}: {
  title: string;
  children: ReactNode;
  confirmLabel?: string;
  onConfirm?: () => void;
  onCancel: () => void;
  busy?: boolean;
  error?: unknown;
  danger?: boolean;
}) {
  return (
    <Modal
      title={title}
      onClose={onCancel}
      footer={
        <>
          <button className="wk-btn" onClick={onCancel} disabled={busy}>
            {onConfirm ? 'Cancel' : 'OK'}
          </button>
          {onConfirm && (
            <button className={`wk-btn ${danger ? 'primary biz-danger-fill' : 'primary'}`} onClick={onConfirm} disabled={busy} autoFocus>
              {busy ? <Spinner /> : confirmLabel}
            </button>
          )}
        </>
      }
    >
      <div className="biz-confirm">{children}</div>
      <ErrorNote error={error} />
    </Modal>
  );
}

/** Runs async actions with a busy flag and an error slot for the UI. */
export function useAction() {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const run = useCallback(async <T,>(label: string, fn: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false }> => {
    setBusy(label);
    setError(null);
    try {
      return { ok: true, value: await fn() };
    } catch (err) {
      setError(err);
      return { ok: false };
    } finally {
      setBusy(null);
    }
  }, []);
  return { busy, error, setError, run };
}

/** Modal close that asks before throwing away unsaved edits. */
export function useGuardedClose(dirty: boolean, close: () => void) {
  const [asking, setAsking] = useState(false);
  const request = useCallback(() => (dirty ? setAsking(true) : close()), [dirty, close]);
  const dialog = asking ? (
    <ConfirmDialog title="Discard changes?" confirmLabel="Discard" onConfirm={close} onCancel={() => setAsking(false)}>
      <p>You have unsaved changes. Close without saving?</p>
    </ConfirmDialog>
  ) : null;
  return { request, dialog };
}
