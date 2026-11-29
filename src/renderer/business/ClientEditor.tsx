import { Plus, ExternalLink, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { browser } from '../bridge';
import { ErrorNote, Field, Modal, Spinner, useAsync } from '../components';
import { formatDay, today } from '../../business/dates';
import { displayStatus } from '../../business/invoice-math';
import { proposalStatus } from '../../business/proposal-math';
import { formatMoney } from '../../business/money';
import { CLIENT_STATUSES, LOG_KINDS, type ClientRow, type LogKind } from '../../business/types';
import { api } from './api';
import { LoadError } from './ClientsTab';
import {
  CLIENT_STATUS_LABEL,
  ColorDot,
  ConfirmDialog,
  InvoiceStatusBadge,
  LOG_KIND_LABEL,
  plural,
  ProjectStatusBadge,
  ProposalStatusBadge,
  useAction,
  useBiz,
  useGuardedClose,
  type Editor,
} from './shared';

type Form = { name: string; company: string; email: string; phone: string; website: string; status: string; followUp: string; notes: string };
const EMPTY: Form = { name: '', company: '', email: '', phone: '', website: '', status: 'lead', followUp: '', notes: '' };
const toForm = (c: ClientRow): Form => ({ name: c.name, company: c.company, email: c.email, phone: c.phone, website: c.website, status: c.status, followUp: c.followUp ?? '', notes: c.notes });

export function ClientEditor({ editor, active }: { editor: Extract<Editor, { kind: 'client' }>; active: boolean }) {
  const biz = useBiz();
  const isNew = editor.id == null;
  const detail = useAsync(() => (editor.id ? api.getClient(editor.id) : Promise.resolve(null)), [editor.id, biz.version]);
  const [form, setForm] = useState<Form | null>(isNew ? EMPTY : null);
  const [saved, setSaved] = useState<Form | null>(isNew ? EMPTY : null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const save = useAction();
  const del = useAction();

  useEffect(() => {
    if (detail.data && !form) {
      setForm(toForm(detail.data.client));
      setSaved(toForm(detail.data.client));
    }
  }, [detail.data, form]);

  const dirty = !!form && !!saved && JSON.stringify(form) !== JSON.stringify(saved);
  const guard = useGuardedClose(dirty, biz.close);
  const set = (patch: Partial<Form>) => setForm((f) => (f ? { ...f, ...patch } : f));

  const onSave = async () => {
    if (!form) return;
    const res = await save.run('save', () => api.saveClient({ ...form, id: editor.id ?? undefined, followUp: form.followUp || null }));
    if (!res.ok) return;
    biz.changed();
    if (isNew) {
      browser().toast(`Added ${res.value.name}`);
      biz.replace({ kind: 'client', id: res.value.id });
    } else {
      setForm(toForm(res.value));
      setSaved(toForm(res.value));
      browser().toast('Client saved');
    }
  };

  const onDelete = async () => {
    if (!editor.id) return;
    const res = await del.run('delete', () => api.deleteClient(editor.id!));
    if (!res.ok) return;
    const { unlinkedProjects } = res.value;
    browser().toast(unlinkedProjects ? `Client deleted. ${plural(unlinkedProjects, 'project')} kept without a client.` : 'Client deleted');
    biz.changed();
    biz.close();
  };

  const client = detail.data?.client;
  const title = isNew ? 'New client' : (client?.name ?? 'Client');
  const subDialog = guard.dialog || confirmDelete;
  const proposalCount = detail.data?.proposals.length ?? 0;
  const onClose = active && !subDialog ? guard.request : () => {};

  if (!form) {
    return (
      <Modal title={title} onClose={onClose} wide>
        {detail.loading ? <Spinner label="Loading client…" /> : <LoadError error={detail.error} retry={detail.reload} />}
      </Modal>
    );
  }

  const footer = (
    <>
      {!isNew && (
        <button className="wk-btn danger" onClick={() => setConfirmDelete(true)} disabled={!!save.busy}>
          Delete
        </button>
      )}
      <span className="wk-spacer" />
      <button className="wk-btn" onClick={guard.request} disabled={!!save.busy}>
        {dirty || isNew ? 'Cancel' : 'Close'}
      </button>
      <button className="wk-btn primary" onClick={onSave} disabled={!!save.busy || (!isNew && !dirty)}>
        {save.busy ? <Spinner /> : isNew ? 'Add client' : 'Save'}
      </button>
    </>
  );

  return (
    <>
      <Modal title={title} onClose={onClose} wide footer={footer}>
        <div className={isNew ? '' : 'biz-split'}>
          <form
            className="biz-form"
            onSubmit={(e) => {
              e.preventDefault();
              onSave();
            }}
          >
            <div className="wk-grid two">
              <Field label="Name *">
                <input className="wk-input" value={form.name} onChange={(e) => set({ name: e.target.value })} maxLength={200} autoFocus={isNew} required />
              </Field>
              <Field label="Company">
                <input className="wk-input" value={form.company} onChange={(e) => set({ company: e.target.value })} maxLength={200} />
              </Field>
              <Field label="Email">
                <input className="wk-input" type="email" value={form.email} onChange={(e) => set({ email: e.target.value })} maxLength={254} />
              </Field>
              <Field label="Phone">
                <input className="wk-input" type="tel" value={form.phone} onChange={(e) => set({ phone: e.target.value })} maxLength={40} />
              </Field>
            </div>
            <Field label="Website">
              <div className="wk-row biz-nowrap">
                <input className="wk-input" value={form.website} placeholder="example.com" onChange={(e) => set({ website: e.target.value })} maxLength={2000} />
                {saved?.website && saved.website === form.website && (
                  <button type="button" className="wk-btn small" onClick={() => browser().openUrl(saved.website, { newTab: true })} title="Open in a new tab">
                    Open <ExternalLink size={13} />
                  </button>
                )}
              </div>
            </Field>
            <div className="wk-grid two">
              <Field label="Status">
                <select className="wk-select" value={form.status} onChange={(e) => set({ status: e.target.value })}>
                  {CLIENT_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {CLIENT_STATUS_LABEL[s]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Next follow-up" hint={form.followUp && form.followUp < today() ? 'This follow-up is overdue.' : undefined}>
                <div className="wk-row biz-nowrap">
                  <input className="wk-input" type="date" value={form.followUp} onChange={(e) => set({ followUp: e.target.value })} />
                  {form.followUp && (
                    <button type="button" className="wk-btn small ghost" onClick={() => set({ followUp: '' })}>
                      Clear
                    </button>
                  )}
                </div>
              </Field>
            </div>
            <Field label="Notes">
              <textarea className="wk-textarea" value={form.notes} onChange={(e) => set({ notes: e.target.value })} maxLength={10000} rows={4} />
            </Field>
            <ErrorNote error={save.error} />
            <button type="submit" hidden />
          </form>

          {!isNew && detail.data && <ClientSide clientId={editor.id!} detail={detail.data} reload={detail.reload} />}
        </div>
      </Modal>
      {guard.dialog}
      {confirmDelete && client && (
        <ConfirmDialog
          title={client.invoiceCount || proposalCount ? "Can't delete this client" : `Delete ${client.name}?`}
          confirmLabel="Delete client"
          onConfirm={client.invoiceCount || proposalCount ? undefined : onDelete}
          onCancel={() => {
            setConfirmDelete(false);
            del.setError(null);
          }}
          busy={!!del.busy}
          error={del.error}
        >
          {client.invoiceCount ? (
            <p>
              {client.name} has {plural(client.invoiceCount, 'invoice')}. Invoices are financial records and must keep their client, so delete those invoices first — or set
              this client's status to <strong>Past</strong> to keep everything.
            </p>
          ) : proposalCount ? (
            <p>
              {client.name} has {plural(proposalCount, 'proposal')}. Delete those proposals first — or set this client's status to <strong>Past</strong> to keep everything.
            </p>
          ) : (
            <>
              <p>This permanently deletes the client{detail.data?.log.length ? ` and ${plural(detail.data.log.length, 'communication log entry', 'communication log entries')}` : ''}.</p>
              {client.projectCount > 0 && <p>{plural(client.projectCount, 'project')} will be kept, without a client.</p>}
            </>
          )}
        </ConfirmDialog>
      )}
    </>
  );
}

function ClientSide({ clientId, detail, reload }: { clientId: number; detail: NonNullable<Awaited<ReturnType<typeof api.getClient>>>; reload: () => void }) {
  const biz = useBiz();
  const [entry, setEntry] = useState<{ date: string; kind: LogKind; text: string }>({ date: today(), kind: 'call', text: '' });
  const add = useAction();
  const now = today();

  const addEntry = async () => {
    const res = await add.run('add', () => api.addClientLog(clientId, entry));
    if (!res.ok) return;
    setEntry((e) => ({ ...e, text: '' }));
    biz.changed();
  };
  const removeEntry = async (entryId: number) => {
    const res = await add.run('remove', () => api.deleteClientLog(entryId));
    if (res.ok) {
      browser().toast('Entry deleted');
      reload();
      biz.changed();
    }
  };

  return (
    <aside className="biz-side">
      <section>
        <h3>Communication log</h3>
        <div className="biz-log-add">
          <div className="wk-row biz-nowrap">
            <select className="wk-select" value={entry.kind} onChange={(e) => setEntry({ ...entry, kind: e.target.value as LogKind })} aria-label="Type">
              {LOG_KINDS.map((k) => (
                <option key={k} value={k}>
                  {LOG_KIND_LABEL[k]}
                </option>
              ))}
            </select>
            <input className="wk-input" type="date" value={entry.date} onChange={(e) => setEntry({ ...entry, date: e.target.value })} aria-label="Date" />
          </div>
          <textarea
            className="wk-textarea biz-short"
            placeholder="What was discussed?"
            value={entry.text}
            maxLength={5000}
            onChange={(e) => setEntry({ ...entry, text: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && entry.text.trim()) addEntry();
            }}
          />
          <div className="wk-row end">
            <button className="wk-btn small primary" onClick={addEntry} disabled={!entry.text.trim() || !entry.date || !!add.busy}>
              {add.busy === 'add' ? <Spinner /> : 'Add to log'}
            </button>
          </div>
          <ErrorNote error={add.error} />
        </div>
        {detail.log.length === 0 ? (
          <p className="wk-muted wk-small">No entries yet. Log calls, emails and meetings to keep a history of this relationship.</p>
        ) : (
          <ul className="biz-log">
            {detail.log.map((e) => (
              <li key={e.id}>
                <div className="wk-row">
                  <span className="wk-badge">{LOG_KIND_LABEL[e.kind]}</span>
                  <span className="wk-muted wk-small">{formatDay(e.date)}</span>
                  <span className="wk-spacer" />
                  <button className="wk-btn ghost small" onClick={() => removeEntry(e.id)} disabled={!!add.busy} aria-label="Delete entry">
                    <X size={14} />
                  </button>
                </div>
                <p>{e.text}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <div className="wk-row">
          <h3>Projects</h3>
          <span className="wk-spacer" />
          <button className="wk-btn small ghost" onClick={() => biz.open({ kind: 'project', id: null, clientId })}>
            <Plus size={14} />
            Project
          </button>
        </div>
        {detail.projects.length === 0 ? (
          <p className="wk-muted wk-small">No projects for this client.</p>
        ) : (
          <ul className="biz-mini-list">
            {detail.projects.map((p) => (
              <li key={p.id}>
                <button onClick={() => biz.open({ kind: 'project', id: p.id })}>
                  <ColorDot color={p.color} />
                  <span className="biz-grow">{p.name}</span>
                  <ProjectStatusBadge status={p.status} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <div className="wk-row">
          <h3>Invoices</h3>
          <span className="wk-spacer" />
          <button className="wk-btn small ghost" onClick={() => biz.open({ kind: 'invoice', id: null, clientId })}>
            <Plus size={14} />
            Invoice
          </button>
        </div>
        {detail.invoices.length === 0 ? (
          <p className="wk-muted wk-small">No invoices for this client.</p>
        ) : (
          <ul className="biz-mini-list">
            {detail.invoices.map((inv) => (
              <li key={inv.id}>
                <button onClick={() => biz.open({ kind: 'invoice', id: inv.id })}>
                  <span className="biz-grow">{inv.number}</span>
                  <span className="wk-small">{formatMoney(inv.total, inv.currency)}</span>
                  <InvoiceStatusBadge status={displayStatus(inv, now)} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <div className="wk-row">
          <h3>Proposals</h3>
          <span className="wk-spacer" />
          <button className="wk-btn small ghost" onClick={() => biz.open({ kind: 'proposal', id: null, clientId })}>
            <Plus size={14} />
            Proposal
          </button>
        </div>
        {detail.proposals.length === 0 ? (
          <p className="wk-muted wk-small">No proposals for this client.</p>
        ) : (
          <ul className="biz-mini-list">
            {detail.proposals.map((p) => (
              <li key={p.id}>
                <button onClick={() => biz.open({ kind: 'proposal', id: p.id })}>
                  <span className="biz-grow">
                    {p.number} <span className="wk-muted">· {p.title}</span>
                  </span>
                  <span className="wk-small">{formatMoney(p.total, p.currency)}</span>
                  <ProposalStatusBadge status={proposalStatus(p, now)} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </aside>
  );
}
