import { Plus, ArrowDown, ArrowUp, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { browser } from '../bridge';
import { EmptyState, ErrorNote, Field, Modal, Spinner, useAsync } from '../components';
import { addDays, daysBetween, formatDay, today } from '../../business/dates';
import { CURRENCIES, CURRENCY_CODES } from '../../business/money';
import { DEFAULT_SECTIONS, MAX_SECTIONS, proposalStatus } from '../../business/proposal-math';
import type { ProposalRow, ProposalSection, ProposalStatus } from '../../business/types';
import { api } from './api';
import { LoadError } from './ClientsTab';
import { blankItem, discountToForm, DiscountFields, itemsToForm, LineItemsEditor, parsePricing, previewTotals, TotalsTable, type PricingForm } from './pricing';
import { ConfirmDialog, ProposalStatusBadge, useAction, useBiz, useGuardedClose, type Editor } from './shared';

type Form = PricingForm & {
  clientId: string;
  projectId: string;
  title: string;
  issueDate: string;
  validUntil: string;
  sections: ProposalSection[];
};

const toForm = (p: ProposalRow): Form => ({
  clientId: String(p.clientId),
  projectId: p.projectId ? String(p.projectId) : '',
  title: p.title,
  issueDate: p.issueDate,
  validUntil: p.validUntil,
  currency: p.currency,
  sections: p.sections.map((s) => ({ ...s })),
  items: itemsToForm(p.items, p.currency),
  discountType: p.discountType,
  discountValue: discountToForm(p.discountType, p.discountValue, p.currency),
});

const PLACEHOLDERS: Record<string, string> = {
  Introduction: 'A short note: who you are, what you understood about their needs, and what you propose.',
  Scope: 'What is included (and what is not): deliverables, pages, features, rounds of revisions…',
  Timeline: 'Milestones and dates, e.g.\nWeek 1–2: discovery and design\nWeek 3–5: build\nWeek 6: launch',
  Terms: 'Payment schedule (e.g. 50% upfront), what happens with changes in scope, cancellation, ownership…',
};

function parseForm(form: Form): { input: Record<string, unknown> } | { error: string } {
  if (!form.clientId) return { error: 'Choose a client for this proposal.' };
  if (!form.title.trim()) return { error: 'Give the proposal a title, e.g. "Website redesign".' };
  const blank = form.sections.findIndex((s) => !s.heading.trim());
  if (blank >= 0) return { error: `Section ${blank + 1} needs a heading.` };
  const pricing = parsePricing(form);
  if ('error' in pricing) return pricing;
  return { input: { ...form, clientId: Number(form.clientId), projectId: form.projectId ? Number(form.projectId) : null, items: pricing.items, discountValue: pricing.discountValue } };
}

export function ProposalEditor({ editor, active }: { editor: Extract<Editor, { kind: 'proposal' }>; active: boolean }) {
  const biz = useBiz();
  const isNew = editor.id == null;
  const loaded = useAsync(() => (editor.id ? api.getProposal(editor.id) : Promise.resolve(null)), [editor.id, biz.version]);
  const clients = useAsync(() => api.listClients(), [biz.version]);
  const projects = useAsync(() => api.listProjects(), [biz.version]);
  const nextNumber = useAsync(() => (isNew ? api.nextProposalNumber().then((n) => n.number) : Promise.resolve('')), [isNew, biz.version]);
  const [form, setForm] = useState<Form | null>(null);
  const [saved, setSaved] = useState<Form | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const act = useAction();

  useEffect(() => {
    if (form || !isNew || !biz.companyLoaded || !projects.data) return;
    const project = editor.projectId ? projects.data.find((p) => p.id === editor.projectId) : undefined;
    const issue = today();
    const f: Form = {
      clientId: editor.clientId ? String(editor.clientId) : project?.clientId ? String(project.clientId) : '',
      projectId: project ? String(project.id) : '',
      title: project?.name ?? '',
      issueDate: issue,
      validUntil: addDays(issue, biz.company.defaultValidDays),
      currency: project?.currency ?? biz.company.defaultCurrency,
      sections: DEFAULT_SECTIONS.map((s) => ({ ...s })),
      items: [blankItem()],
      discountType: 'none',
      discountValue: '',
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

  const proposal = loaded.data;
  const dirty = !!form && !!saved && JSON.stringify(form) !== JSON.stringify(saved);
  const guard = useGuardedClose(dirty, biz.close);
  const onClose = active && !guard.dialog && !confirmDelete ? guard.request : () => {};
  const locked = proposal?.status === 'accepted' || proposal?.status === 'declined';
  const totals = useMemo(() => (form ? previewTotals(form) : null), [form]);
  const set = (patch: Partial<Form>) => setForm((f) => (f ? { ...f, ...patch } : f));
  const setSection = (i: number, patch: Partial<ProposalSection>) => set({ sections: form!.sections.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const moveSection = (i: number, by: number) => {
    const next = [...form!.sections];
    const [s] = next.splice(i, 1);
    next.splice(i + by, 0, s);
    set({ sections: next });
  };

  const persist = async (): Promise<ProposalRow | null> => {
    if (!form) return null;
    if (!isNew && !dirty && proposal) return proposal;
    const parsed = parseForm(form);
    if ('error' in parsed) {
      act.setError(parsed.error);
      return null;
    }
    const res = await act.run('save', () => api.saveProposal({ ...parsed.input, id: editor.id ?? undefined }));
    if (!res.ok) return null;
    setForm(toForm(res.value));
    setSaved(toForm(res.value));
    biz.changed();
    return res.value;
  };

  const onSave = async () => {
    const p = await persist();
    if (!p) return;
    if (isNew) {
      browser().toast(`Created ${p.number}`);
      biz.replace({ kind: 'proposal', id: p.id });
    } else browser().toast(`${p.number} saved`);
  };

  const setStatus = async (status: ProposalStatus) => {
    const p = locked ? proposal : await persist();
    if (!p) return;
    const res = await act.run('status', () => api.setProposalStatus(p.id, status));
    if (!res.ok) return;
    const label = { draft: 'moved back to draft', sent: locked ? 'reopened' : 'marked as sent', accepted: 'marked as accepted', declined: 'marked as declined' }[status];
    browser().toast(`${p.number} ${label}`);
    setForm(toForm(res.value));
    setSaved(toForm(res.value));
    biz.changed();
  };

  const exportPdf = async () => {
    const p = locked ? proposal : await persist();
    if (!p) return;
    if (isNew) biz.replace({ kind: 'proposal', id: p.id });
    const res = await act.run('export', () => api.exportProposalPdf(p.id));
    if (res.ok && !res.value.cancelled) {
      biz.exported(res.value.path);
      browser().toast(`Saved ${p.number}.pdf`);
    }
  };

  const duplicate = async () => {
    const p = locked ? proposal : await persist();
    if (!p) return;
    const res = await act.run('duplicate', () => api.duplicateProposal(p.id));
    if (!res.ok) return;
    browser().toast(`Duplicated as ${res.value.number}`);
    biz.changed();
    biz.replace({ kind: 'proposal', id: res.value.id });
  };

  const toInvoice = async () => {
    if (!proposal) return;
    const res = await act.run('invoice', () => api.proposalToInvoice(proposal.id));
    if (!res.ok) return;
    browser().toast(`Created draft ${res.value.number} from ${proposal.number}`);
    biz.changed();
    biz.open({ kind: 'invoice', id: res.value.id });
  };

  const onDelete = async () => {
    const res = await act.run('delete', () => api.deleteProposal(editor.id!));
    if (!res.ok) return;
    browser().toast(`${proposal?.number ?? 'Proposal'} deleted`);
    biz.changed();
    biz.close();
  };

  const title = isNew ? `New proposal${nextNumber.data ? ` · ${nextNumber.data}` : ''}` : (proposal?.number ?? 'Proposal');

  if (!form) {
    const failed = loaded.error || projects.error;
    return (
      <Modal title={title} onClose={onClose} wide>
        {failed ? <LoadError error={failed} retry={() => (loaded.reload(), projects.reload())} /> : <Spinner label="Loading proposal…" />}
      </Modal>
    );
  }

  if (isNew && clients.data && clients.data.length === 0) {
    return (
      <Modal title="New proposal" onClose={onClose}>
        <EmptyState
          title="Add a client first"
          text="Every proposal is prepared for a client (a lead is fine). Add one, then come back here."
          action={
            <button className="wk-btn primary" onClick={() => biz.open({ kind: 'client', id: null })}>
              Add a client
            </button>
          }
        />
      </Modal>
    );
  }

  const status = proposal ? proposalStatus(proposal, today()) : 'draft';
  const clientProjects = (projects.data ?? []).filter((p) => !form.clientId || p.clientId == null || String(p.clientId) === form.clientId);
  const busy = !!act.busy;
  const validDays = daysBetween(form.issueDate || today(), form.validUntil || today());
  const missing = DEFAULT_SECTIONS.filter((d) => !form.sections.some((s) => s.heading.trim().toLowerCase() === d.heading.toLowerCase()));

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
      {proposal?.status === 'draft' && (
        <button className="wk-btn" onClick={() => setStatus('sent')} disabled={busy} title="Record that you sent it (Jape doesn't send anything)">
          Mark as sent
        </button>
      )}
      {proposal?.status === 'sent' && (
        <>
          <button className="wk-btn ghost" onClick={() => setStatus('draft')} disabled={busy}>
            Back to draft
          </button>
          <button className="wk-btn" onClick={() => setStatus('declined')} disabled={busy}>
            Declined
          </button>
          <button className="wk-btn" onClick={() => setStatus('accepted')} disabled={busy}>
            Accepted
          </button>
        </>
      )}
      {locked && proposal?.invoiceId == null && (
        <button className="wk-btn" onClick={() => setStatus('sent')} disabled={busy} title="Move back to sent so it can be edited">
          Reopen
        </button>
      )}
      {proposal?.status === 'accepted' &&
        (proposal.invoiceId != null ? (
          <button className="wk-btn primary" onClick={() => biz.open({ kind: 'invoice', id: proposal.invoiceId })} disabled={busy}>
            Open {proposal.invoiceNumber}
          </button>
        ) : (
          <button className="wk-btn primary" onClick={toInvoice} disabled={busy}>
            {act.busy === 'invoice' ? <Spinner /> : 'Create invoice'}
          </button>
        ))}
      {!locked && (
        <button className="wk-btn primary" onClick={onSave} disabled={busy || (!isNew && !dirty)}>
          {act.busy === 'save' ? <Spinner /> : isNew ? 'Create proposal' : 'Save'}
        </button>
      )}
    </>
  );

  return (
    <>
      <Modal title={title} onClose={onClose} wide footer={footer}>
        {proposal && (
          <div className="wk-row biz-inv-meta">
            <ProposalStatusBadge status={status} />
            {proposal.sentDate && <span className="wk-muted wk-small">Sent {formatDay(proposal.sentDate)}</span>}
            {proposal.decidedDate && (
              <span className="wk-muted wk-small">
                · {proposal.status === 'accepted' ? 'Accepted' : 'Declined'} {formatDay(proposal.decidedDate)}
              </span>
            )}
            {status === 'expired' && <span className="biz-text-amber wk-small">· Expired {formatDay(proposal.validUntil)}. Move the valid-until date to extend it.</span>}
            <span className="wk-spacer" />
            {proposal.invoiceId != null && (
              <button className="biz-link" onClick={() => biz.open({ kind: 'invoice', id: proposal.invoiceId })}>
                Invoiced as {proposal.invoiceNumber}
              </button>
            )}
          </div>
        )}
        {locked && (
          <div className="wk-note">
            This proposal has been {proposal!.status}, so it's locked.{' '}
            {proposal!.invoiceId != null ? `It became ${proposal!.invoiceNumber}; delete that invoice to change it.` : 'Reopen it to make changes.'}
          </div>
        )}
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
          <Field label="Title *">
            <input className="wk-input" value={form.title} maxLength={200} onChange={(e) => set({ title: e.target.value })} placeholder="e.g. Website redesign" autoFocus={isNew} />
          </Field>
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
                  set({ issueDate, validUntil: issueDate && form.issueDate && form.validUntil ? addDays(issueDate, Math.max(0, validDays)) : form.validUntil });
                }}
              />
            </Field>
            <Field label="Valid until *" hint={validDays >= 0 && form.issueDate && form.validUntil ? `${validDays} days` : undefined}>
              <input className="wk-input" type="date" value={form.validUntil} min={form.issueDate} onChange={(e) => set({ validUntil: e.target.value })} />
            </Field>
            <div className="wk-field">
              <span className="wk-label">Valid for</span>
              <div className="wk-row">
                {[14, 30, 60].map((d) => (
                  <button key={d} type="button" className={`wk-btn small ${validDays === d ? 'primary' : ''}`} onClick={() => form.issueDate && set({ validUntil: addDays(form.issueDate, d) })}>
                    {d} days
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="wk-field">
            <span className="wk-label">Sections</span>
            {form.sections.length === 0 && <p className="wk-muted wk-small">No sections. The PDF will show just the pricing.</p>}
            <ol className="biz-sections">
              {form.sections.map((s, i) => (
                <li key={i}>
                  <div className="biz-section-head">
                    <input className="wk-input biz-section-title" value={s.heading} maxLength={120} onChange={(e) => setSection(i, { heading: e.target.value })} placeholder="Heading" aria-label={`Section ${i + 1} heading`} />
                    <button type="button" className="wk-btn small ghost" disabled={i === 0} onClick={() => moveSection(i, -1)} aria-label={`Move ${s.heading || 'section'} up`}>
                      <ArrowUp size={14} />
                    </button>
                    <button type="button" className="wk-btn small ghost" disabled={i === form.sections.length - 1} onClick={() => moveSection(i, 1)} aria-label={`Move ${s.heading || 'section'} down`}>
                      <ArrowDown size={14} />
                    </button>
                    <button type="button" className="wk-btn small ghost" onClick={() => set({ sections: form.sections.filter((_, j) => j !== i) })} aria-label={`Remove ${s.heading || 'section'}`}>
                      <X size={14} />
                    </button>
                  </div>
                  <textarea
                    className="wk-textarea biz-section-body"
                    value={s.body}
                    maxLength={20000}
                    onChange={(e) => setSection(i, { body: e.target.value })}
                    placeholder={PLACEHOLDERS[s.heading] ?? 'Plain text. Leave a blank line between paragraphs.'}
                    aria-label={`${s.heading || `Section ${i + 1}`} text`}
                  />
                </li>
              ))}
            </ol>
            <div className="wk-row">
              <button type="button" className="wk-btn small" onClick={() => set({ sections: [...form.sections, { heading: '', body: '' }] })} disabled={form.sections.length >= MAX_SECTIONS}>
                <Plus size={14} />
                Add section
              </button>
              {missing.map((d) => (
                <button key={d.heading} type="button" className="wk-btn small ghost" onClick={() => set({ sections: [...form.sections, { ...d }] })} disabled={form.sections.length >= MAX_SECTIONS}>
                  <Plus size={13} /> {d.heading}
                </button>
              ))}
              <span className="wk-muted wk-small">Empty sections are left out of the PDF.</span>
            </div>
          </div>

          <div className="wk-field">
            <span className="wk-label">Pricing</span>
            <LineItemsEditor form={form} totals={totals!} onChange={set} />
          </div>

          <div className="biz-inv-bottom">
            <div className="wk-stack biz-grow">
              <DiscountFields form={form} onChange={set} />
            </div>
            <TotalsTable totals={totals!} currency={form.currency} />
          </div>
        </fieldset>
        <ErrorNote error={act.error} />
      </Modal>
      {guard.dialog}
      {confirmDelete && proposal && (
        <ConfirmDialog title={`Delete ${proposal.number}?`} confirmLabel="Delete proposal" onConfirm={onDelete} onCancel={() => setConfirmDelete(false)} busy={busy} error={act.error}>
          <p>This proposal will be permanently deleted. Its number ({proposal.number}) won't be reused.</p>
          {proposal.invoiceNumber && <p>{proposal.invoiceNumber} was created from it and will be kept.</p>}
        </ConfirmDialog>
      )}
    </>
  );
}
