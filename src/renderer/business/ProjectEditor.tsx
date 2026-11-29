import { Plus, ExternalLink, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { browser } from '../bridge';
import { ErrorNote, Field, Modal, Spinner, useAsync } from '../components';
import { today } from '../../business/dates';
import { displayStatus } from '../../business/invoice-math';
import { CURRENCY_CODES, formatMoney, minorToInput, parseMoney } from '../../business/money';
import { PROJECT_COLORS, PROJECT_STATUSES, type ProjectDetail, type ProjectLink, type ProjectRow } from '../../business/types';
import { api } from './api';
import { LoadError } from './ClientsTab';
import { proposalStatus } from '../../business/proposal-math';
import { formatDuration } from '../../business/time-math';
import { ConfirmDialog, DueDate, InvoiceStatusBadge, plural, PROJECT_STATUS_LABEL, ProposalStatusBadge, useAction, useBiz, useGuardedClose, type Editor } from './shared';

type Form = {
  name: string;
  clientId: string;
  description: string;
  color: string;
  status: string;
  startDate: string;
  deadline: string;
  budget: string;
  currency: string;
  hourlyRate: string;
  links: ProjectLink[];
  notes: string;
};

const toForm = (p: ProjectRow): Form => ({
  name: p.name,
  clientId: p.clientId ? String(p.clientId) : '',
  description: p.description,
  color: p.color,
  status: p.status,
  startDate: p.startDate ?? '',
  deadline: p.deadline ?? '',
  budget: p.budget == null ? '' : minorToInput(p.budget, p.currency),
  currency: p.currency,
  hourlyRate: p.hourlyRate == null ? '' : minorToInput(p.hourlyRate, p.currency),
  links: p.links,
  notes: p.notes,
});

/** Normalises what someone typed into an openable http(s) URL, or null. */
export function openableUrl(raw: string): string | null {
  const s = raw.trim();
  if (/^https?:\/\/[^\s/]+\.[^\s]+/i.test(s)) return s;
  if (/^[\w-]+(\.[\w-]+)+([/?#]\S*)?$/.test(s)) return `https://${s}`;
  return null;
}

export function ProjectEditor({ editor, active }: { editor: Extract<Editor, { kind: 'project' }>; active: boolean }) {
  const biz = useBiz();
  const isNew = editor.id == null;
  const detail = useAsync(() => (editor.id ? api.getProject(editor.id) : Promise.resolve(null)), [editor.id, biz.version]);
  const clients = useAsync(() => api.listClients(), [biz.version]);
  const blank: Form = {
    name: '',
    clientId: editor.clientId ? String(editor.clientId) : '',
    description: '',
    color: PROJECT_COLORS[0],
    status: 'planning',
    startDate: today(),
    deadline: '',
    budget: '',
    currency: biz.company.defaultCurrency,
    hourlyRate: '',
    links: [],
    notes: '',
  };
  const [form, setForm] = useState<Form | null>(isNew ? blank : null);
  const [saved, setSaved] = useState<Form | null>(isNew ? blank : null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const save = useAction();
  const del = useAction();

  useEffect(() => {
    if (detail.data && !form) {
      setForm(toForm(detail.data.project));
      setSaved(toForm(detail.data.project));
    }
  }, [detail.data, form]);

  const dirty = !!form && !!saved && JSON.stringify(form) !== JSON.stringify(saved);
  const guard = useGuardedClose(dirty, biz.close);
  const set = (patch: Partial<Form>) => setForm((f) => (f ? { ...f, ...patch } : f));
  // A project's links double as its tab group: save your open tabs into it, reopen them later.
  const addOpenTabs = () => {
    const have = new Set(form!.links.map((l) => openableUrl(l.url)));
    const fresh = browser()
      .openTabs()
      .filter((t) => !t.private && !have.has(t.url))
      .slice(0, 20 - form!.links.length)
      .map((t) => ({ label: t.title.slice(0, 100), url: t.url }));
    if (!fresh.length) return browser().toast('No new tabs to add');
    set({ links: [...form!.links.filter((l) => l.url.trim() || l.label.trim()), ...fresh] });
    browser().toast(`Added ${fresh.length} tab${fresh.length === 1 ? '' : 's'} — save the project to keep them`);
  };
  const openAllLinks = () => {
    const urls = form!.links.map((l) => openableUrl(l.url)).filter((u): u is string => !!u);
    const n = browser().openUrls(urls);
    browser().toast(`Opened ${n} tab${n === 1 ? '' : 's'}`);
  };
  const setLink = (i: number, patch: Partial<ProjectLink>) => set({ links: form!.links.map((l, j) => (j === i ? { ...l, ...patch } : l)) });

  const onSave = async () => {
    if (!form) return;
    let budget: number | null = null;
    if (form.budget.trim()) {
      budget = parseMoney(form.budget, form.currency);
      if (budget == null) {
        save.setError(`Budget "${form.budget}" isn't a valid amount.`);
        return;
      }
    }
    let hourlyRate: number | null = null;
    if (form.hourlyRate.trim()) {
      hourlyRate = parseMoney(form.hourlyRate, form.currency);
      if (hourlyRate == null) {
        save.setError(`Hourly rate "${form.hourlyRate}" isn't a valid amount.`);
        return;
      }
    }
    const links = form.links.filter((l) => l.url.trim() || l.label.trim());
    const res = await save.run('save', () =>
      api.saveProject({ ...form, id: editor.id ?? undefined, clientId: form.clientId ? Number(form.clientId) : null, startDate: form.startDate || null, deadline: form.deadline || null, budget, hourlyRate, links }),
    );
    if (!res.ok) return;
    biz.changed();
    if (isNew) {
      browser().toast(`Created ${res.value.name}`);
      biz.replace({ kind: 'project', id: res.value.id });
    } else {
      setForm(toForm(res.value));
      setSaved(toForm(res.value));
      browser().toast('Project saved');
    }
  };

  const onDelete = async () => {
    const res = await del.run('delete', () => api.deleteProject(editor.id!));
    if (!res.ok) return;
    const { deletedTasks, unlinkedInvoices } = res.value;
    const parts = [deletedTasks && `${plural(deletedTasks, 'task')} deleted`, unlinkedInvoices && `${plural(unlinkedInvoices, 'invoice')} kept`].filter(Boolean);
    browser().toast(`Project deleted${parts.length ? ` (${parts.join(', ')})` : ''}`);
    biz.changed();
    biz.close();
  };

  const project = detail.data?.project;
  const title = isNew ? 'New project' : (project?.name ?? 'Project');
  const onClose = active && !guard.dialog && !confirmDelete ? guard.request : () => {};

  if (!form) {
    return (
      <Modal title={title} onClose={onClose} wide>
        {detail.loading ? <Spinner label="Loading project…" /> : <LoadError error={detail.error} retry={detail.reload} />}
      </Modal>
    );
  }

  const overdue = form.deadline && form.status !== 'done' && form.deadline < today();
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
        {save.busy ? <Spinner /> : isNew ? 'Create project' : 'Save'}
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
              <Field label="Project name *">
                <input className="wk-input" value={form.name} onChange={(e) => set({ name: e.target.value })} maxLength={200} autoFocus={isNew} />
              </Field>
              <Field label="Client">
                <select className="wk-select" value={form.clientId} onChange={(e) => set({ clientId: e.target.value })}>
                  <option value="">No client</option>
                  {(clients.data ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                      {c.company ? ` (${c.company})` : ''}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Status">
                <select className="wk-select" value={form.status} onChange={(e) => set({ status: e.target.value })}>
                  {PROJECT_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {PROJECT_STATUS_LABEL[s]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Colour">
                <div className="biz-swatches" role="radiogroup" aria-label="Colour">
                  {PROJECT_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      role="radio"
                      aria-checked={form.color === c}
                      aria-label={c}
                      className={form.color === c ? 'on' : ''}
                      style={{ background: c }}
                      onClick={() => set({ color: c })}
                    />
                  ))}
                </div>
              </Field>
              <Field label="Start date">
                <input className="wk-input" type="date" value={form.startDate} onChange={(e) => set({ startDate: e.target.value })} />
              </Field>
              <Field label="Deadline" hint={overdue ? <span className="biz-text-red">This deadline has passed.</span> : undefined}>
                <input className={`wk-input ${overdue ? 'biz-input-alert' : ''}`} type="date" value={form.deadline} onChange={(e) => set({ deadline: e.target.value })} />
              </Field>
              <Field label="Budget">
                <input className="wk-input" inputMode="decimal" placeholder="0.00" value={form.budget} onChange={(e) => set({ budget: e.target.value })} />
              </Field>
              <Field label="Currency">
                <select className="wk-select" value={form.currency} onChange={(e) => set({ currency: e.target.value })}>
                  {CURRENCY_CODES.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </Field>
              <Field
                label={`Hourly rate (${form.currency})`}
                hint={
                  biz.company.defaultHourlyRate && form.currency === biz.company.defaultCurrency
                    ? `Empty uses your default, ${formatMoney(biz.company.defaultHourlyRate, biz.company.defaultCurrency)}/h.`
                    : 'For time tracked on this project.'
                }
              >
                <input className="wk-input" inputMode="decimal" placeholder="0.00" value={form.hourlyRate} onChange={(e) => set({ hourlyRate: e.target.value })} />
              </Field>
            </div>
            <Field label="Description">
              <textarea className="wk-textarea biz-short" value={form.description} onChange={(e) => set({ description: e.target.value })} maxLength={2000} />
            </Field>

            <div className="wk-field">
              <div className="wk-row">
                <span className="wk-label">Links &amp; tabs</span>
                <span className="wk-spacer" />
                <button type="button" className="wk-btn small" onClick={addOpenTabs} disabled={form.links.length >= 20} title="Save the tabs you have open as this project's links">
                  Add open tabs
                </button>
                <button type="button" className="wk-btn small" onClick={openAllLinks} disabled={!form.links.some((l) => openableUrl(l.url))} title="Open every link as a tab">
                  Open all as tabs
                </button>
              </div>
              {form.links.map((l, i) => {
                const url = openableUrl(l.url);
                return (
                  <div className="biz-link-row" key={i}>
                    <input className="wk-input" placeholder="Label (e.g. Figma)" value={l.label} maxLength={100} onChange={(e) => setLink(i, { label: e.target.value })} aria-label="Link label" />
                    <input className="wk-input" placeholder="https://…" value={l.url} maxLength={2000} onChange={(e) => setLink(i, { url: e.target.value })} aria-label="Link URL" />
                    <button type="button" className="wk-btn small" disabled={!url} onClick={() => url && browser().openUrl(url, { newTab: true })} title="Open in a new tab">
                      <ExternalLink size={13} />
                    </button>
                    <button type="button" className="wk-btn small ghost" onClick={() => set({ links: form.links.filter((_, j) => j !== i) })} aria-label="Remove link">
                      <X size={14} />
                    </button>
                  </div>
                );
              })}
              <div>
                <button type="button" className="wk-btn small" onClick={() => set({ links: [...form.links, { label: '', url: '' }] })} disabled={form.links.length >= 20}>
                  <Plus size={14} />
                  Add link
                </button>
              </div>
            </div>

            <Field label="Notes">
              <textarea className="wk-textarea biz-short" value={form.notes} onChange={(e) => set({ notes: e.target.value })} maxLength={10000} />
            </Field>
            <ErrorNote error={save.error} />
            <button type="submit" hidden />
          </form>
          {!isNew && detail.data && <ProjectSide detail={detail.data} />}
        </div>
      </Modal>
      {guard.dialog}
      {confirmDelete && project && (
        <ConfirmDialog title={`Delete ${project.name}?`} confirmLabel="Delete project" onConfirm={onDelete} onCancel={() => setConfirmDelete(false)} busy={!!del.busy} error={del.error}>
          <p>This permanently deletes the project{project.totalTasks ? ` and its ${plural(project.totalTasks, 'task')}` : ''}.</p>
          {project.invoiceCount > 0 && <p>{plural(project.invoiceCount, 'invoice')} will be kept, but no longer linked to this project.</p>}
          {project.trackedSeconds > 0 && <p>Its tracked time ({formatDuration(project.trackedSeconds)}) will be kept, without a project.</p>}
          {detail.data && detail.data.proposals.length > 0 && <p>{plural(detail.data.proposals.length, 'proposal')} will be kept, but no longer linked to this project.</p>}
        </ConfirmDialog>
      )}
    </>
  );
}

function ProjectSide({ detail }: { detail: ProjectDetail }) {
  const biz = useBiz();
  const { project, tasks, invoices, proposals } = detail;
  const [title, setTitle] = useState('');
  const [due, setDue] = useState('');
  const act = useAction();
  const now = today();

  const addTask = async () => {
    const res = await act.run('add', () => api.saveTask({ title, projectId: project.id, dueDate: due || null }));
    if (res.ok) {
      setTitle('');
      setDue('');
      biz.changed();
    }
  };
  const toggle = async (id: number, done: boolean) => {
    const res = await act.run('toggle', () => api.setTaskDone(id, done));
    if (res.ok) biz.changed();
  };

  // Budget vs. what's been invoiced in the project's currency (drafts don't count yet).
  const billed = invoices.filter((i) => i.currency === project.currency && i.status !== 'draft');
  const invoiced = billed.reduce((a, i) => a + i.total, 0);
  const paid = billed.filter((i) => i.status === 'paid').reduce((a, i) => a + i.total, 0);
  const doneCount = tasks.filter((t) => t.done).length;

  return (
    <aside className="biz-side">
      {project.budget != null && (
        <section>
          <h3>Budget</h3>
          <div className="biz-progress" aria-hidden="true">
            <span style={{ width: `${Math.min(100, project.budget ? (invoiced / project.budget) * 100 : 0)}%`, background: invoiced > project.budget ? 'var(--danger)' : project.color }} />
          </div>
          <p className="wk-small">
            Invoiced <strong>{formatMoney(invoiced, project.currency)}</strong> of {formatMoney(project.budget, project.currency)}
            {paid > 0 && <span className="wk-muted"> · {formatMoney(paid, project.currency)} paid</span>}
          </p>
        </section>
      )}

      {project.trackedSeconds > 0 && (
        <section>
          <h3>Time</h3>
          <p className="wk-small">
            <strong>{formatDuration(project.trackedSeconds)}</strong> tracked
            {project.unbilledSeconds > 0 && <span className="wk-muted"> · {formatDuration(project.unbilledSeconds)} billable, not invoiced yet</span>}
          </p>
        </section>
      )}

      <section>
        <div className="wk-row">
          <h3>Tasks</h3>
          <span className="wk-muted wk-small">
            {doneCount}/{tasks.length} done
          </span>
        </div>
        <form
          className="biz-quick-task"
          onSubmit={(e) => {
            e.preventDefault();
            if (title.trim()) addTask();
          }}
        >
          <input className="wk-input" placeholder="Add a task…" value={title} maxLength={300} onChange={(e) => setTitle(e.target.value)} aria-label="New task" />
          <input className="wk-input" type="date" value={due} onChange={(e) => setDue(e.target.value)} aria-label="Due date" />
          <button className="wk-btn small primary" disabled={!title.trim() || !!act.busy}>
            Add
          </button>
        </form>
        <ErrorNote error={act.error} />
        {tasks.length === 0 ? (
          <p className="wk-muted wk-small">No tasks yet.</p>
        ) : (
          <ul className="biz-mini-list">
            {tasks.map((t) => (
              <li key={t.id} className={t.done ? 'biz-done' : ''}>
                <div className="biz-mini-task">
                  <input type="checkbox" checked={t.done} onChange={(e) => toggle(t.id, e.target.checked)} aria-label={`Mark ${t.title} as ${t.done ? 'not done' : 'done'}`} />
                  <button className="biz-grow biz-plain" onClick={() => biz.open({ kind: 'task', id: t.id })}>
                    {t.title}
                  </button>
                  {t.dueDate && <DueDate date={t.dueDate} today={now} quiet={t.done} />}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <div className="wk-row">
          <h3>Invoices</h3>
          <span className="wk-spacer" />
          <button className="wk-btn small ghost" onClick={() => biz.open({ kind: 'invoice', id: null, clientId: project.clientId, projectId: project.id })}>
            <Plus size={14} />
            Invoice
          </button>
        </div>
        {invoices.length === 0 ? (
          <p className="wk-muted wk-small">No invoices for this project.</p>
        ) : (
          <ul className="biz-mini-list">
            {invoices.map((inv) => (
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
          <button className="wk-btn small ghost" onClick={() => biz.open({ kind: 'proposal', id: null, clientId: project.clientId, projectId: project.id })}>
            <Plus size={14} />
            Proposal
          </button>
        </div>
        {proposals.length === 0 ? (
          <p className="wk-muted wk-small">No proposals for this project.</p>
        ) : (
          <ul className="biz-mini-list">
            {proposals.map((p) => (
              <li key={p.id}>
                <button onClick={() => biz.open({ kind: 'proposal', id: p.id })}>
                  <span className="biz-grow">{p.number}</span>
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
