import { Plus } from 'lucide-react';
import { useState, type KeyboardEvent } from 'react';
import { browser, invoke } from '../bridge';
import { Card, EmptyState, Field, Modal, Spinner } from '../components';
import { newId, normalizeSiteUrl, type LocalSite, type Method, type SendResult } from '../../developer/model';
import { formatMs, statusTone, timeAgo } from './lib/format';
import { ConfirmModal, type DevStore } from './shared';

type Check = { state: 'checking' } | { state: 'done'; result: SendResult; at: number };
const SUGGESTED = [
  { name: 'React / Next.js', url: 'http://localhost:3000/' },
  { name: 'Vite', url: 'http://localhost:5173/' },
  { name: 'Django / Rails', url: 'http://localhost:8000/' },
  { name: 'Spring / Tomcat', url: 'http://localhost:8080/' },
];

/** HEAD first (cheap); servers that don't support HEAD get a GET. */
async function checkSite(url: string): Promise<SendResult> {
  const send = (method: Method) => invoke<SendResult>('dev:send', { id: newId(), method, url, headers: [], body: null, maxBytes: 64 * 1024, timeoutMs: 5000 });
  try {
    const head = await send('HEAD');
    return head.ok && (head.status === 405 || head.status === 501) ? await send('GET') : head;
  } catch (err) {
    return { ok: false, kind: 'network', error: err instanceof Error ? err.message : String(err), elapsedMs: 0 };
  }
}

function SiteStatus({ check }: { check: Check | undefined }) {
  if (!check) return <span className="wk-muted wk-small">Not checked</span>;
  if (check.state === 'checking') return <Spinner label="Checking…" />;
  const r = check.result;
  return (
    <span className="wk-row dev-nowrap wk-small" title={`Checked ${timeAgo(check.at)}`}>
      {r.ok ? (
        <>
          <span className="wk-badge green">Up</span>
          <span className={`wk-badge ${statusTone(r.status)}`}>
            {r.status} {r.statusText}
          </span>
          <span className="wk-muted">{formatMs(r.elapsedMs)}</span>
        </>
      ) : (
        <>
          <span className="wk-badge red">Down</span>
          <span className="wk-muted dev-status-error">{r.error}</span>
        </>
      )}
    </span>
  );
}

function SiteModal({ site, onSave, onClose }: { site: LocalSite | null; onSave: (name: string, url: string) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(site?.name ?? '');
  const [url, setUrl] = useState(site?.url ?? 'http://localhost:3000');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const clean = normalizeSiteUrl(url);
    if (!clean) return setError('Enter an http:// or https:// address, e.g. http://localhost:3000.');
    setBusy(true);
    try {
      await onSave(name.trim() || new URL(clean).host, clean);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  const onEnter = (e: KeyboardEvent) => e.key === 'Enter' && submit();
  return (
    <Modal
      title={site ? 'Edit site' : 'Add local site'}
      onClose={onClose}
      footer={
        <>
          <button className="wk-btn" onClick={onClose}>
            Cancel
          </button>
          <button className="wk-btn primary" onClick={submit} disabled={busy}>
            {site ? 'Save' : 'Add site'}
          </button>
        </>
      }
    >
      <Field label="Name">
        <input className="wk-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="My app" autoFocus onKeyDown={onEnter} />
      </Field>
      <Field label="URL" hint="localhost, 127.0.0.1 or any address your dev server listens on.">
        <input className="wk-input code" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={onEnter} spellCheck={false} />
      </Field>
      {error && <p className="wk-error">{error}</p>}
    </Modal>
  );
}

export function Localhost({ store }: { store: DevStore }) {
  const sites = store.state.sites;
  const [checks, setChecks] = useState<Record<string, Check>>({});
  const [editing, setEditing] = useState<LocalSite | 'new' | null>(null);
  const [removing, setRemoving] = useState<LocalSite | null>(null);

  const check = async (site: LocalSite) => {
    setChecks((c) => ({ ...c, [site.id]: { state: 'checking' } }));
    const result = await checkSite(site.url);
    setChecks((c) => ({ ...c, [site.id]: { state: 'done', result, at: Date.now() } }));
  };
  const checkAll = () => sites.forEach(check);
  const open = (site: LocalSite) => browser().openUrl(site.url, { newTab: true });

  const save = async (name: string, url: string) => {
    if (editing === 'new' || editing === null) await store.saveSites([...sites, { id: newId(), name, url }]);
    else await store.saveSites(sites.map((s) => (s.id === editing.id ? { ...s, name, url } : s)));
  };
  const existing = new Set(sites.map((s) => s.url));
  const suggestions = SUGGESTED.filter((s) => !existing.has(s.url));

  return (
    <div className="wk-stack">
      <Card
        title="Local dev sites"
        actions={
          <div className="wk-row">
            {sites.length > 0 && (
              <button className="wk-btn small" onClick={checkAll}>
                Check all
              </button>
            )}
            <button className="wk-btn small primary" onClick={() => setEditing('new')}>
              <Plus size={14} />
              Add site
            </button>
          </div>
        }
      >
        {sites.length === 0 ? (
          <EmptyState
            title="No local sites yet"
            text="Save the dev servers you run (http://localhost:3000, a Vite app, an API) to open them in one click and see whether they're up."
            action={
              <button className="wk-btn primary" onClick={() => setEditing('new')}>
                Add a site
              </button>
            }
          />
        ) : (
          <div className="dev-scroll">
            <table className="wk-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>URL</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {sites.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <strong>{s.name}</strong>
                    </td>
                    <td className="wk-mono dev-break">{s.url}</td>
                    <td>
                      <SiteStatus check={checks[s.id]} />
                    </td>
                    <td className="num">
                      <div className="wk-row end dev-nowrap">
                        <button className="wk-btn small primary" onClick={() => open(s)}>
                          Open
                        </button>
                        <button className="wk-btn small" onClick={() => check(s)} disabled={checks[s.id]?.state === 'checking'}>
                          Check
                        </button>
                        <button className="wk-btn small ghost" onClick={() => setEditing(s)}>
                          Edit
                        </button>
                        <button className="wk-btn small ghost danger" onClick={() => setRemoving(s)}>
                          Remove
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {suggestions.length > 0 && (
        <div className="wk-row wk-small">
          <span className="wk-muted wk-small">Quick add</span>
          {suggestions.map((s) => (
            <button key={s.url} className="wk-btn small" onClick={() => store.saveSites([...sites, { id: newId(), name: s.name, url: s.url }]).catch(() => {})}>
              <Plus size={13} /> {s.name} <span className="wk-muted wk-mono">{new URL(s.url).port}</span>
            </button>
          ))}
        </div>
      )}

      {editing && <SiteModal site={editing === 'new' ? null : editing} onSave={save} onClose={() => setEditing(null)} />}
      {removing && (
        <ConfirmModal title="Remove site?" confirmLabel="Remove" onConfirm={() => store.saveSites(sites.filter((s) => s.id !== removing.id)).catch(() => {})} onClose={() => setRemoving(null)}>
          "{removing.name}" ({removing.url}) will be removed from your list. The server itself isn't affected.
        </ConfirmModal>
      )}
    </div>
  );
}
