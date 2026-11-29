import { useEffect, useMemo, useState } from 'react';
import { browser } from '../bridge';
import { EmptyState, ErrorNote, Field, Modal, Spinner, useAsync } from '../components';
import { addDays, daysBetween, formatDay, today } from '../../business/dates';
import { displayStatus } from '../../business/invoice-math';
import { CURRENCIES, CURRENCY_CODES } from '../../business/money';
import type { InvoiceRow, InvoiceStatus } from '../../business/types';
import { api } from './api';
import { LoadError } from './ClientsTab';
import { blankItem, discountToForm, DiscountFields, itemsToForm, LineItemsEditor, parsePricing, previewTotals, TotalsTable, type PricingForm } from './pricing';
import { ConfirmDialog, InvoiceStatusBadge, plural, useAction, useBiz, useGuardedClose, type Editor } from './shared';

type Form = PricingForm & {
  clientId: string;
  projectId: string;
  issueDate: string;
  dueDate: string;
  notes: string;
  terms: string;
};

const toForm = (inv: InvoiceRow): Form => ({
  clientId: String(inv.clientId),
  projectId: inv.projectId ? String(inv.projectId) : '',
  issueDate: inv.issueDate,
  dueDate: inv.dueDate,
  currency: inv.currency,
  items: itemsToForm(inv.items, inv.currency),
  discountType: inv.discountType,
  discountValue: discountToForm(inv.discountType, inv.discountValue, inv.currency),
  notes: inv.notes,
  terms: inv.terms,
});

/** Turns the form's text fields into the numbers the main process expects, or says what's wrong. */
function parseForm(form: Form): { input: Record<string, unknown> } | { error: string } {
  if (!form.clientId) return { error: 'Choose a client for this invoice.' };
  const pricing = parsePricing(form);
  if ('error' in pricing) return pricing;
  return {
    input: { ...form, clientId: Number(form.clientId), projectId: form.projectId ? Number(form.projectId) : null, items: pricing.items, discountValue: pricing.discountValue },
  };
}

export function InvoiceEditor({ editor, active }: { editor: Extract<Editor, { kind: 'invoice' }>; active: boolean }) {
  const biz = useBiz();
  const isNew = editor.id == null;
  const loaded = useAsync(() => (editor.id ? api.getInvoice(editor.id) : Promise.resolve(null)), [editor.id, biz.version]);
  const clients = useAsync(() => api.listClients(), [biz.version]);
  const projects = useAsync(() => api.listProjects(), [biz.version]);
  const nextNumber = useAsync(() => (isNew ? api.nextInvoiceNumber().then((n) => n.number) : Promise.resolve('')), [isNew, biz.version]);
  const [form, setForm] = useState<Form | null>(null);
  const [saved, setSaved] = useState<Form | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const act = useAction();

  // A new invoice starts from the company defaults (and the client/project it was opened from).
  useEffect(() => {
    if (form || !isNew || !biz.companyLoaded || !projects.data) return;
    const project = editor.projectId ? projects.data.find((p) => p.id === editor.projectId) : undefined;
    const issue = today();
    const f: Form = {
      clientId: editor.clientId ? String(editor.clientId) : project?.clientId ? String(project.clientId) : '',
      projectId: project ? String(project.id) : '',
      issueDate: issue,
      dueDate: addDays(issue, biz.company.defaultDueDays),
      currency: project?.currency ?? biz.company.defaultCurrency,
      items: [blankItem()],
      discountType: 'none',
      discountValue: '',
      notes: '',
      terms: biz.company.paymentTerms,
    };
    setForm(f);
    setSaved(f);
  }, [form, isNew, biz.companyLoaded, biz.company, projects.data, editor.clientId, editor.projectId]);

  useEffect(() => {
    if (loaded.data && !form) {
      setForm(toForm(loaded.data));
      setSaved(toForm(loaded.data));
    }
  }, [loaded.data, form]);

  const invoice = loaded.data;
  const dirty = !!form && !!saved && JSON.stringify(form) !== JSON.stringify(saved);
  const guard = useGuardedClose(dirty, biz.close);
  const onClose = active && !guard.dialog && !confirmDelete ? guard.request : () => {};
  const locked = invoice?.status === 'paid';
  const totals = useMemo(() => (form ? previewTotals(form) : null), [form]);
  const set = (patch: Partial<Form>) => setForm((f) => (f ? { ...f, ...patch } : f));

  /** Saves pending edits. Returns the stored invoice, or null if validation failed. */
  const persist = async (): Promise<InvoiceRow | null> => {
    if (!form) return null;
    if (!isNew && !dirty && invoice) return invoice;
    const parsed = parseForm(form);
    if ('error' in parsed) {
      act.setError(parsed.error);
      return null;
    }
    const res = await act.run('save', () => api.saveInvoice({ ...parsed.input, id: editor.id ?? undefined }));
    if (!res.ok) return null;
    setForm(toForm(res.value));
    setSaved(toForm(res.value));
    biz.changed();
    return res.value;
  };

  const onSave = async () => {
    const inv = await persist();
    if (!inv) return;
    if (isNew) {
      browser().toast(`Created ${inv.number}`);
      biz.replace({ kind: 'invoice', id: inv.id });
    } else browser().toast(`${inv.number} saved`);
  };

  const setStatus = async (status: InvoiceStatus) => {
    const inv = locked ? invoice : await persist();
    if (!inv) return;
    const res = await act.run('status', () => api.setInvoiceStatus(inv.id, status));
    if (!res.ok) return;
    const label = { draft: 'moved back to draft', sent: inv.status === 'paid' ? 'marked as unpaid' : 'marked as sent', paid: 'marked as paid' }[status];
    browser().toast(`${inv.number} ${label}`);
    setForm(toForm(res.value));
    setSaved(toForm(res.value));
    biz.changed();
  };

  const exportPdf = async () => {
    const inv = locked ? invoice : await persist();
    if (!inv) return;
    if (isNew) biz.replace({ kind: 'invoice', id: inv.id });
    const res = await act.run('export', () => api.exportInvoicePdf(inv.id));
    if (res.ok && !res.value.cancelled) {
      biz.exported(res.value.path);
      browser().toast(`Saved ${inv.number}.pdf`);
    }
  };

  const duplicate = async () => {
    const inv = locked ? invoice : await persist();
    if (!inv) return;
    const res = await act.run('duplicate', () => api.duplicateInvoice(inv.id));
    if (!res.ok) return;
    browser().toast(`Duplicated as ${res.value.number}`);
    biz.changed();
    biz.replace({ kind: 'invoice', id: res.value.id });
  };

  const onDelete = async () => {
    const res = await act.run('delete', () => api.deleteInvoice(editor.id!));
    if (!res.ok) return;
    browser().toast(`${invoice?.number ?? 'Invoice'} deleted`);
    biz.changed();
    biz.close();
  };

  const title = isNew ? `New invoice${nextNumber.data ? ` · ${nextNumber.data}` : ''}` : (invoice?.number ?? 'Invoice');

  if (!form) {
    const failed = loaded.error || projects.error;
    return (
      <Modal title={title} onClose={onClose} wide>
        {failed ? <LoadError error={failed} retry={() => (loaded.reload(), projects.reload())} /> : <Spinner label="Loading invoice…" />}
      </Modal>
    );
  }

  if (isNew && clients.data && clients.data.length === 0) {
    return (
      <Modal title="New invoice" onClose={onClose}>
        <EmptyState
          title="Add a client first"
          text="Every invoice is addressed to a client. Add one, then come back here to bill them."
          action={
            <button className="wk-btn primary" onClick={() => biz.open({ kind: 'client', id: null })}>
              Add a client
            </button>
          }
        />
      </Modal>
    );
  }

  const status = invoice ? displayStatus(invoice, today()) : 'draft';
  const clientProjects = (projects.data ?? []).filter((p) => !form.clientId || p.clientId == null || String(p.clientId) === form.clientId);
  const busy = !!act.busy;
  const termDays = daysBetween(form.issueDate || today(), form.dueDate || today());

  const footer = (
    <>
      {!isNew && (
        <button className="wk-btn danger" onClick={() => setConfirmDelete(true)} disabled={busy}>
          Delete
        </button>
      )}
      {!isNew && (
        <button className="wk-btn" onClick={duplicate} disabled={busy} title="Copy as a new draft dated today">
          {act.busy === 'duplicate' ? <Spinner /> : 'Duplicate'}
        </button>
      )}
      <span className="wk-spacer" />
      <button className="wk-btn" onClick={exportPdf} disabled={busy} title={dirty ? 'Saves your changes, then exports' : 'Save as a PDF file'}>
        {act.busy === 'export' ? <Spinner label="Exporting…" /> : 'Export PDF'}
      </button>
      {invoice?.status === 'draft' && (
        <button className="wk-btn" onClick={() => setStatus('sent')} disabled={busy}>
          Mark as sent
        </button>
      )}
      {invoice?.status === 'sent' && (
        <>
          <button className="wk-btn ghost" onClick={() => setStatus('draft')} disabled={busy}>
            Back to draft
          </button>
          <button className="wk-btn" onClick={() => setStatus('paid')} disabled={busy}>
            Mark as paid
          </button>
        </>
      )}
      {locked && (
        <button className="wk-btn" onClick={() => setStatus('sent')} disabled={busy}>
          Mark as unpaid
        </button>
      )}
      {!locked && (
        <button className="wk-btn primary" onClick={onSave} disabled={busy || (!isNew && !dirty)}>
          {act.busy === 'save' ? <Spinner /> : isNew ? 'Create invoice' : 'Save'}
        </button>
      )}
    </>
  );

  return (
    <>
      <Modal title={title} onClose={onClose} wide footer={footer}>
        {invoice && (
          <div className="wk-row biz-inv-meta">
            <InvoiceStatusBadge status={status} />
            {invoice.sentDate && <span className="wk-muted wk-small">Sent {formatDay(invoice.sentDate)}</span>}
            {invoice.paidDate && <span className="wk-muted wk-small">· Paid {formatDay(invoice.paidDate)}</span>}
            {status === 'overdue' && <span className="biz-text-red wk-small">· {-daysBetween(today(), invoice.dueDate)} days past due</span>}
            <span className="wk-spacer" />
            {invoice.proposalId != null && (
              <button className="biz-link" onClick={() => biz.open({ kind: 'proposal', id: invoice.proposalId })}>
                From proposal {invoice.proposalNumber}
              </button>
            )}
            {invoice.timeEntryCount > 0 && (
              <span className="wk-muted wk-small" title="These entries show as billed in Time, and become unbilled again if this invoice is deleted">
                {plural(invoice.timeEntryCount, 'time entry', 'time entries')} billed here
              </span>
            )}
          </div>
        )}
        {locked && <div className="wk-note">This invoice is paid, so it's locked. Mark it as unpaid to make changes.</div>}
        {!biz.company.name && biz.companyLoaded && (
          <div className="wk-note biz-note-row">
            <span>Your business details aren't set yet, so the PDF won't show who it's from.</span>
            {!dirty && (
              <button className="wk-btn small" onClick={() => biz.goTab('company')}>
                Add business details
              </button>
            )}
          </div>
        )}

        <fieldset className="biz-fieldset" disabled={locked || busy}>
          <div className="wk-grid three">
            <Field label="Client *">
              <select
                className="wk-select"
                value={form.clientId}
                onChange={(e) => {
                  const clientId = e.target.value;
                  const project = projects.data?.find((p) => String(p.id) === form.projectId);
                  set({ clientId, projectId: project && project.clientId != null && String(project.clientId) !== clientId ? '' : form.projectId });
                }}
              >
                <option value="">Choose a client…</option>
                {(clients.data ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.company && c.company !== c.name ? ` (${c.company})` : ''}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Project">
              <select
                className="wk-select"
                value={form.projectId}
                onChange={(e) => {
                  const project = projects.data?.find((p) => String(p.id) === e.target.value);
                  set({ projectId: e.target.value, clientId: !form.clientId && project?.clientId ? String(project.clientId) : form.clientId });
                }}
              >
                <option value="">No project</option>
                {clientProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Currency">
              <select className="wk-select" value={form.currency} onChange={(e) => set({ currency: e.target.value })}>
                {CURRENCY_CODES.map((c) => (
                  <option key={c} value={c}>
                    {c} — {CURRENCIES[c].name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Issue date *">
              <input
                className="wk-input"
                type="date"
                value={form.issueDate}
                onChange={(e) => {
                  const issueDate = e.target.value;
                  // Moving the issue date keeps the same payment window.
                  set({ issueDate, dueDate: issueDate && form.issueDate && form.dueDate ? addDays(issueDate, Math.max(0, termDays)) : form.dueDate });
                }}
              />
            </Field>
            <Field label="Due date *" hint={termDays >= 0 && form.issueDate && form.dueDate ? (termDays === 0 ? 'Due on receipt' : `Net ${termDays} days`) : undefined}>
              <input className="wk-input" type="date" value={form.dueDate} min={form.issueDate} onChange={(e) => set({ dueDate: e.target.value })} />
            </Field>
            <div className="wk-field">
              <span className="wk-label">Due in</span>
              <div className="wk-row">
                {[7, 14, 30].map((d) => (
                  <button key={d} type="button" className={`wk-btn small ${termDays === d ? 'primary' : ''}`} onClick={() => form.issueDate && set({ dueDate: addDays(form.issueDate, d) })}>
                    {d} days
                  </button>
                ))}
              </div>
            </div>
          </div>

          <LineItemsEditor form={form} totals={totals!} onChange={set} />

          <div className="biz-inv-bottom">
            <div className="wk-stack biz-grow">
              <DiscountFields form={form} onChange={set} />
              <Field label="Notes" hint="Shown on the invoice, e.g. a thank-you or project reference.">
                <textarea className="wk-textarea biz-short" value={form.notes} maxLength={5000} onChange={(e) => set({ notes: e.target.value })} />
              </Field>
              <Field label="Payment terms" hint="How to pay you: bank details, accepted methods, late fees.">
                <textarea className="wk-textarea biz-short" value={form.terms} maxLength={2000} onChange={(e) => set({ terms: e.target.value })} />
              </Field>
            </div>
            <TotalsTable totals={totals!} currency={form.currency} />
          </div>
        </fieldset>
        <ErrorNote error={act.error} />
      </Modal>
      {guard.dialog}
      {confirmDelete && invoice && (
        <ConfirmDialog title={`Delete ${invoice.number}?`} confirmLabel="Delete invoice" onConfirm={onDelete} onCancel={() => setConfirmDelete(false)} busy={busy} error={act.error}>
          {invoice.status === 'draft' ? (
            <p>This draft will be permanently deleted.</p>
          ) : (
            <p>
              This invoice has been {invoice.status === 'paid' ? 'paid' : 'sent'}. Deleting it removes it from your records for good. Its number ({invoice.number}) won't be reused.
            </p>
          )}
          {invoice.timeEntryCount > 0 && <p>Its {plural(invoice.timeEntryCount, 'time entry', 'time entries')} will be marked as unbilled again, so you can bill them later.</p>}
          {invoice.proposalNumber && <p>Proposal {invoice.proposalNumber} will no longer be linked to it, and can be turned into an invoice again.</p>}
        </ConfirmDialog>
      )}
    </>
  );
}
