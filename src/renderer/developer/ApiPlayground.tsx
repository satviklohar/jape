import { ChevronDown, ChevronRight, Pencil, X } from 'lucide-react';
import { useDeferredValue, useMemo, useState, type KeyboardEvent } from 'react';
import { invoke } from '../bridge';
import { EmptyState, ErrorNote, Field, Modal, Spinner, toast } from '../components';
import { checkJson, formatJsonError } from '../../developer/json-check';
import { AUTH_TYPES, emptyDraft, METHODS, newId, newRow, type AuthType, type BodyType, type Method, type RequestDraft, type SendResult } from '../../developer/model';
import { missingVariables, prepareRequest, splitUrlQuery, substitute, variablesOf } from '../../developer/request-builder';
import { EnvironmentsModal } from './EnvironmentsModal';
import { ResponseViewer } from './ResponseViewer';
import { deleteCollection, deleteRequest, findRequest, renameCollection, renameRequest, saveRequest, type SaveTarget } from './lib/collections';
import { formatMs, statusTone, timeAgo } from './lib/format';
import { ConfirmModal, KeyValueEditor, PromptModal, Segmented, type DevStore } from './shared';

type ReqTab = 'params' | 'headers' | 'auth' | 'body';
type Source = { collectionId: string; requestId: string; name: string; snapshot: string };
type Dialog =
  | { kind: 'save' }
  | { kind: 'envs' }
  | { kind: 'renameCollection'; id: string; name: string }
  | { kind: 'deleteCollection'; id: string; name: string; count: number }
  | { kind: 'renameRequest'; id: string; name: string }
  | { kind: 'deleteRequest'; id: string; name: string }
  | { kind: 'clearHistory' };

const AUTH_LABELS: Record<AuthType, string> = { none: 'None', bearer: 'Bearer token', basic: 'Basic auth', apikey: 'API key header' };
const BODY_LABELS: Record<BodyType, string> = { none: 'None', json: 'JSON', text: 'Text', form: 'Form URL-encoded' };

export function MethodTag({ method }: { method: string }) {
  return <span className={`dev-method dev-m-${method}`}>{method === 'DELETE' ? 'DEL' : method === 'OPTIONS' ? 'OPT' : method}</span>;
}

export function ApiPlayground({ store }: { store: DevStore }) {
  const { collections, environments, history, encryption } = store.state;
  const [draft, setDraft] = useState<RequestDraft>(emptyDraft);
  const [source, setSource] = useState<Source | null>(null);
  const [reqTab, setReqTab] = useState<ReqTab>('params');
  const [side, setSide] = useState<'collections' | 'history'>('collections');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [errors, setErrors] = useState<string[]>([]);
  const [sending, setSending] = useState<string | null>(null);
  const [response, setResponse] = useState<{ result: SendResult; method: Method; seq: number } | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);

  const activeEnv = environments.environments.find((e) => e.id === environments.activeId) ?? null;
  const patch = (p: Partial<RequestDraft>) => setDraft((d) => ({ ...d, ...p }));
  const missing = useMemo(() => missingVariables(draft, activeEnv), [draft, activeEnv]);
  const vars = useMemo(() => variablesOf(activeEnv), [activeEnv]);
  const liveSource = source && findRequest(collections, source.requestId) ? source : null;
  const dirty = liveSource ? JSON.stringify(draft) !== liveSource.snapshot : false;

  const load = (request: RequestDraft, from: Source | null) => {
    setDraft(structuredClone(request));
    setSource(from);
    setErrors([]);
  };

  /** Moves "?a=1&b=2" typed into the URL into param rows. */
  const extractQuery = () => {
    const { base, params } = splitUrlQuery(draft.url);
    if (!params.length) return;
    patch({ url: base, params: [...draft.params, ...params.map((p) => newRow(p.key, p.value))] });
  };

  async function send() {
    if (sending) return;
    const id = newId();
    const prepared = prepareRequest(draft, activeEnv, id);
    if (!prepared.ok) {
      setErrors(prepared.errors);
      return;
    }
    setErrors([]);
    setSending(id);
    setResponse(null);
    const snapshot = structuredClone(draft);
    let result: SendResult;
    try {
      result = await invoke<SendResult>('dev:send', prepared.request);
    } catch (err) {
      result = { ok: false, kind: 'network', error: err instanceof Error ? err.message : String(err), elapsedMs: 0 };
    }
    setSending(null);
    setResponse((prev) => ({ result, method: prepared.request.method, seq: (prev?.seq ?? 0) + 1 }));
    if (result.ok || result.kind !== 'cancelled') {
      store.addHistory({ at: Date.now(), request: snapshot, status: result.ok ? result.status : null, elapsedMs: result.elapsedMs, error: result.ok ? null : result.error });
    }
  }

  const cancel = () => sending && invoke('dev:cancel', sending);

  async function quickSave() {
    if (!liveSource) return setDialog({ kind: 'save' });
    try {
      const next = saveRequest(collections, { collectionId: liveSource.collectionId }, liveSource.name, draft, liveSource.requestId);
      await store.saveCollections(next.collections);
      setSource({ ...liveSource, snapshot: JSON.stringify(draft) });
      toast(`Saved "${liveSource.name}"`);
    } catch {
      // saveCollections already reported the problem
    }
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      send();
    }
  };

  const enabledCount = (rows: { enabled: boolean; key: string }[]) => rows.filter((r) => r.enabled && r.key.trim()).length || undefined;

  return (
    <div className="dev-play" onKeyDown={onKeyDown}>
      <aside className="dev-side wk-card">
        <div className="dev-seg dev-side-tabs" role="tablist">
          <button role="tab" aria-selected={side === 'collections'} className={side === 'collections' ? 'on' : ''} onClick={() => setSide('collections')}>
            Collections
          </button>
          <button role="tab" aria-selected={side === 'history'} className={side === 'history' ? 'on' : ''} onClick={() => setSide('history')}>
            History {history.length > 0 && <span className="wk-count">{history.length}</span>}
          </button>
        </div>

        {side === 'collections' ? (
          collections.length === 0 ? (
            <EmptyState title="No saved requests" text="Build a request and press Save to keep it in a collection." />
          ) : (
            <div className="dev-side-list">
              {collections.map((c) => {
                const isCollapsed = collapsed.has(c.id);
                return (
                  <div key={c.id} className="dev-coll">
                    <div className="dev-coll-head">
                      <button
                        className="dev-coll-name"
                        aria-expanded={!isCollapsed}
                        onClick={() =>
                          setCollapsed((s) => {
                            const n = new Set(s);
                            if (n.has(c.id)) n.delete(c.id);
                            else n.add(c.id);
                            return n;
                          })
                        }
                      >
                        <span className="dev-caret">{isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}</span>
                        <span className="dev-ellipsis">{c.name}</span>
                        <span className="wk-count">{c.requests.length}</span>
                      </button>
                      <button className="wk-btn ghost icon dev-mini" title="Rename collection" aria-label="Rename collection" onClick={() => setDialog({ kind: 'renameCollection', id: c.id, name: c.name })}>
                        <Pencil size={13} />
                      </button>
                      <button
                        className="wk-btn ghost icon dev-mini"
                        title="Delete collection"
                        aria-label="Delete collection"
                        onClick={() => setDialog({ kind: 'deleteCollection', id: c.id, name: c.name, count: c.requests.length })}
                      >
                        <X size={14} />
                      </button>
                    </div>
                    {!isCollapsed &&
                      (c.requests.length === 0 ? (
                        <p className="wk-muted wk-small dev-indent">Empty</p>
                      ) : (
                        c.requests.map((r) => (
                          <div key={r.id} className={`dev-req-item ${liveSource?.requestId === r.id ? 'on' : ''}`}>
                            <button
                              className="dev-req-load"
                              title={r.request.url}
                              onClick={() => load(r.request, { collectionId: c.id, requestId: r.id, name: r.name, snapshot: JSON.stringify(r.request) })}
                            >
                              <MethodTag method={r.request.method} />
                              <span className="dev-ellipsis">{r.name}</span>
                            </button>
                            <button className="wk-btn ghost icon dev-mini" title="Rename request" aria-label="Rename request" onClick={() => setDialog({ kind: 'renameRequest', id: r.id, name: r.name })}>
                              <Pencil size={13} />
                            </button>
                            <button className="wk-btn ghost icon dev-mini" title="Delete request" aria-label="Delete request" onClick={() => setDialog({ kind: 'deleteRequest', id: r.id, name: r.name })}>
                              <X size={14} />
                            </button>
                          </div>
                        ))
                      ))}
                  </div>
                );
              })}
            </div>
          )
        ) : history.length === 0 ? (
          <EmptyState title="No history yet" text="The last 50 requests you send show up here." />
        ) : (
          <div className="dev-side-list">
            <div className="wk-row end">
              <button className="wk-btn small ghost danger" onClick={() => setDialog({ kind: 'clearHistory' })}>
                Clear history
              </button>
            </div>
            {history.map((h) => (
              <button key={h.id} className="dev-hist-item" title={h.request.url} onClick={() => load(h.request, null)}>
                <span className="wk-row dev-nowrap">
                  <MethodTag method={h.request.method} />
                  <span className="dev-ellipsis wk-mono">{h.request.url || '(no URL)'}</span>
                </span>
                <span className="wk-row dev-nowrap wk-small">
                  {h.status !== null ? <span className={`wk-badge ${statusTone(h.status)}`}>{h.status}</span> : <span className="wk-badge red">Error</span>}
                  {h.elapsedMs !== null && <span className="wk-muted">{formatMs(h.elapsedMs)}</span>}
                  <span className="wk-muted">{timeAgo(h.at)}</span>
                </span>
              </button>
            ))}
          </div>
        )}
      </aside>

      <div className="dev-main wk-stack">
        {store.state.warnings.map((w) => (
          <ErrorNote key={w} error={w} />
        ))}
        <div className="wk-row dev-toolbar">
          <div className="dev-ellipsis dev-title">
            {liveSource ? (
              <>
                <strong>{liveSource.name}</strong>
                {dirty && <span className="wk-badge amber">unsaved</span>}
              </>
            ) : (
              <span className="wk-muted">Unsaved request</span>
            )}
          </div>
          <span className="wk-spacer" />
          <label className="dev-env-pick">
            <span className="wk-label">Environment</span>
            <select
              className="wk-select"
              value={environments.activeId ?? ''}
              onChange={(e) => store.saveEnvironments({ ...environments, activeId: e.target.value || null }).catch(() => {})}
            >
              <option value="">No environment</option>
              {environments.environments.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
          </label>
          <button className="wk-btn small" onClick={() => setDialog({ kind: 'envs' })}>
            Manage
          </button>
          <button className="wk-btn small" onClick={() => load(emptyDraft(), null)} title="Start a new empty request">
            New
          </button>
          <button className="wk-btn small" onClick={quickSave} title={liveSource ? `Save changes to "${liveSource.name}"` : 'Save to a collection'}>
            Save
          </button>
          {liveSource && (
            <button className="wk-btn small" onClick={() => setDialog({ kind: 'save' })}>
              Save as…
            </button>
          )}
        </div>

        <div className="dev-urlbar">
          <select className={`wk-select dev-method-select dev-m-${draft.method}`} value={draft.method} onChange={(e) => patch({ method: e.target.value as Method })} aria-label="Method">
            {METHODS.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
          <input
            className="wk-input code"
            value={draft.url}
            placeholder="https://api.example.com/users or {{baseUrl}}/users"
            aria-label="URL"
            spellCheck={false}
            onChange={(e) => patch({ url: e.target.value })}
            onBlur={extractQuery}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) {
                e.preventDefault();
                send();
              }
            }}
          />
          {sending ? (
            <button className="wk-btn" onClick={cancel}>
              Cancel
            </button>
          ) : (
            <button className="wk-btn primary" onClick={send} title="Send (Enter or ⌘Enter)">
              Send
            </button>
          )}
        </div>
        {missing.length > 0 && (
          <p className="dev-warn wk-small">
            {activeEnv ? `Not defined in "${activeEnv.name}"` : 'No environment selected for'}: {missing.map((m) => `{{${m}}}`).join(', ')}
          </p>
        )}
        {errors.length > 0 && (
          <div className="wk-error" role="alert">
            {errors.length === 1 ? (
              errors[0]
            ) : (
              <ul className="dev-errors">
                {errors.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className="wk-card dev-request">
          <nav className="wk-tabs dev-subtabs" role="tablist">
            {(
              [
                ['params', 'Params', enabledCount(draft.params)],
                ['headers', 'Headers', enabledCount(draft.headers)],
                ['auth', `Auth${draft.auth.type !== 'none' ? ` · ${AUTH_LABELS[draft.auth.type]}` : ''}`, undefined],
                ['body', `Body${draft.bodyType !== 'none' ? ` · ${BODY_LABELS[draft.bodyType]}` : ''}`, undefined],
              ] as [ReqTab, string, number | undefined][]
            ).map(([id, label, count]) => (
              <button key={id} role="tab" aria-selected={reqTab === id} className={reqTab === id ? 'on' : ''} onClick={() => setReqTab(id)}>
                {label}
                {count !== undefined && <span className="wk-count">{count}</span>}
              </button>
            ))}
          </nav>

          {reqTab === 'params' && (
            <div className="wk-stack">
              <p className="wk-muted wk-small">Query parameters are URL-encoded and appended to the URL. Pasting a URL with "?…" moves its parameters here.</p>
              <KeyValueEditor rows={draft.params} onChange={(params) => patch({ params })} addLabel="Add parameter" />
            </div>
          )}
          {reqTab === 'headers' && (
            <div className="wk-stack">
              <p className="wk-muted wk-small">Authorization comes from the Auth tab and Content-Type from the Body tab unless you set them here.</p>
              <KeyValueEditor rows={draft.headers} onChange={(headers) => patch({ headers })} keyLabel="Header" addLabel="Add header" />
            </div>
          )}
          {reqTab === 'auth' && <AuthEditor draft={draft} patch={patch} />}
          {reqTab === 'body' && <BodyEditor draft={draft} patch={patch} vars={vars} />}
        </div>

        <div className="wk-card dev-response-card">
          {sending ? (
            <div className="wk-row">
              <Spinner label="Sending…" />
              <span className="wk-spacer" />
              <button className="wk-btn small" onClick={cancel}>
                Cancel request
              </button>
            </div>
          ) : response ? (
            <ResponseViewer key={response.seq} result={response.result} method={response.method} />
          ) : (
            <EmptyState title="No response yet" text="Enter a URL and press Send. Requests go through Chromium's network stack from Jape, so CORS doesn't apply." />
          )}
        </div>
      </div>

      {dialog?.kind === 'envs' && <EnvironmentsModal value={environments} encryption={encryption} onSave={store.saveEnvironments} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'save' && (
        <SaveRequestModal
          store={store}
          initialName={liveSource?.name ?? suggestName(draft)}
          initialCollectionId={liveSource?.collectionId ?? collections[0]?.id ?? null}
          onSaved={async (target, name) => {
            const next = saveRequest(collections, target, name, draft, null);
            await store.saveCollections(next.collections);
            setSource({ collectionId: next.collectionId, requestId: next.requestId, name: name.trim() || 'Untitled request', snapshot: JSON.stringify(draft) });
            toast(`Saved "${name}"`);
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'renameCollection' && (
        <PromptModal title="Rename collection" label="Name" initial={dialog.name} onSubmit={(name) => store.saveCollections(renameCollection(collections, dialog.id, name)).then(() => {})} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'deleteCollection' && (
        <ConfirmModal title="Delete collection?" onConfirm={() => store.saveCollections(deleteCollection(collections, dialog.id)).catch(() => {})} onClose={() => setDialog(null)}>
          "{dialog.name}" and its {dialog.count} saved request{dialog.count === 1 ? '' : 's'} will be deleted.
        </ConfirmModal>
      )}
      {dialog?.kind === 'renameRequest' && (
        <PromptModal
          title="Rename request"
          label="Name"
          initial={dialog.name}
          onSubmit={async (name) => {
            await store.saveCollections(renameRequest(collections, dialog.id, name));
            if (source?.requestId === dialog.id) setSource({ ...source, name });
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'deleteRequest' && (
        <ConfirmModal title="Delete request?" onConfirm={() => store.saveCollections(deleteRequest(collections, dialog.id)).catch(() => {})} onClose={() => setDialog(null)}>
          "{dialog.name}" will be deleted. The request in the editor stays open.
        </ConfirmModal>
      )}
      {dialog?.kind === 'clearHistory' && (
        <ConfirmModal title="Clear history?" confirmLabel="Clear" onConfirm={() => store.clearHistory().catch(() => toast("Couldn't clear history"))} onClose={() => setDialog(null)}>
          All {history.length} requests in the history will be removed. Saved requests are not affected.
        </ConfirmModal>
      )}
    </div>
  );
}

/** "GET /users/42" from the URL, as a default name. */
function suggestName(draft: RequestDraft): string {
  const url = draft.url.trim().split('?')[0];
  const path = url.replace(/^[a-z]+:\/\/[^/]*/i, '').replace(/^\{\{[^}]+\}\}/, '') || url;
  return `${draft.method} ${path || 'request'}`.slice(0, 80);
}

function AuthEditor({ draft, patch }: { draft: RequestDraft; patch: (p: Partial<RequestDraft>) => void }) {
  const auth = draft.auth;
  const set = (p: Partial<RequestDraft['auth']>) => patch({ auth: { ...auth, ...p } });
  return (
    <div className="wk-stack dev-auth">
      <Field label="Type">
        <select className="wk-select" value={auth.type} onChange={(e) => set({ type: e.target.value as AuthType })}>
          {AUTH_TYPES.map((t) => (
            <option key={t} value={t}>
              {AUTH_LABELS[t]}
            </option>
          ))}
        </select>
      </Field>
      {auth.type === 'none' && <p className="wk-muted wk-small">No Authorization header is added.</p>}
      {auth.type === 'bearer' && (
        <Field label="Token" hint={<>Sent as "Authorization: Bearer &lt;token&gt;". Variables like {'{{token}}'} work here.</>}>
          <input className="wk-input code" value={auth.token} onChange={(e) => set({ token: e.target.value })} spellCheck={false} autoComplete="off" />
        </Field>
      )}
      {auth.type === 'basic' && (
        <div className="wk-grid two">
          <Field label="Username">
            <input className="wk-input" value={auth.username} onChange={(e) => set({ username: e.target.value })} autoComplete="off" />
          </Field>
          <Field label="Password">
            <input className="wk-input" type="password" value={auth.password} onChange={(e) => set({ password: e.target.value })} autoComplete="new-password" />
          </Field>
        </div>
      )}
      {auth.type === 'apikey' && (
        <div className="wk-grid two">
          <Field label="Header name">
            <input className="wk-input code" value={auth.keyName} onChange={(e) => set({ keyName: e.target.value })} spellCheck={false} />
          </Field>
          <Field label="Value">
            <input className="wk-input code" value={auth.keyValue} onChange={(e) => set({ keyValue: e.target.value })} spellCheck={false} autoComplete="off" />
          </Field>
        </div>
      )}
    </div>
  );
}

function BodyEditor({ draft, patch, vars }: { draft: RequestDraft; patch: (p: Partial<RequestDraft>) => void; vars: Map<string, string> }) {
  const deferred = useDeferredValue(draft.body);
  // Validate the JSON as it will be sent, i.e. after {{variables}} are filled in.
  const check = useMemo(() => (draft.bodyType === 'json' && deferred.trim() ? checkJson(substitute(deferred, vars, new Set())) : null), [draft.bodyType, deferred, vars]);
  const noBody = draft.method === 'GET' || draft.method === 'HEAD';
  const format = () => {
    const c = checkJson(draft.body);
    if (c.ok) patch({ body: JSON.stringify(c.value, null, 2) });
    else toast(`Can't format: ${formatJsonError(c.error)}`);
  };
  return (
    <div className="wk-stack">
      <div className="wk-row">
        <Segmented
          label="Body type"
          value={draft.bodyType}
          onChange={(bodyType) => patch({ bodyType })}
          options={(Object.keys(BODY_LABELS) as BodyType[]).map((id) => ({ id, label: BODY_LABELS[id] }))}
        />
        <span className="wk-spacer" />
        {draft.bodyType === 'json' && (
          <button className="wk-btn small" onClick={format}>
            Format JSON
          </button>
        )}
      </div>
      {noBody && draft.bodyType !== 'none' && <p className="dev-warn wk-small">{draft.method} requests can't have a body: switch the method or set Body to None.</p>}
      {draft.bodyType === 'none' && <p className="wk-muted wk-small">This request has no body.</p>}
      {(draft.bodyType === 'json' || draft.bodyType === 'text') && (
        <>
          <textarea
            className="wk-textarea code dev-body-input"
            value={draft.body}
            onChange={(e) => patch({ body: e.target.value })}
            placeholder={draft.bodyType === 'json' ? '{\n  "name": "{{userName}}"\n}' : 'Plain text body'}
            spellCheck={false}
          />
          {check &&
            (check.ok ? <span className="wk-badge green dev-fit">Valid JSON</span> : <p className="wk-error">{formatJsonError(check.error)}</p>)}
        </>
      )}
      {draft.bodyType === 'form' && <KeyValueEditor rows={draft.form} onChange={(form) => patch({ form })} keyLabel="Field" addLabel="Add field" />}
    </div>
  );
}

function SaveRequestModal({
  store,
  initialName,
  initialCollectionId,
  onSaved,
  onClose,
}: {
  store: DevStore;
  initialName: string;
  initialCollectionId: string | null;
  onSaved: (target: SaveTarget, name: string) => Promise<void>;
  onClose: () => void;
}) {
  const collections = store.state.collections;
  const [name, setName] = useState(initialName);
  const [collectionId, setCollectionId] = useState<string>(initialCollectionId ?? '__new');
  const [newName, setNewName] = useState(collections.length ? '' : 'My API');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!name.trim()) return setError('Give the request a name.');
    if (collectionId === '__new' && !newName.trim()) return setError('Name the new collection.');
    setBusy(true);
    try {
      await onSaved(collectionId === '__new' ? { newCollectionName: newName } : { collectionId }, name);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Save request"
      onClose={onClose}
      footer={
        <>
          <button className="wk-btn" onClick={onClose}>
            Cancel
          </button>
          <button className="wk-btn primary" onClick={submit} disabled={busy}>
            Save
          </button>
        </>
      }
    >
      <Field label="Request name">
        <input className="wk-input" value={name} autoFocus onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} />
      </Field>
      <Field label="Collection">
        <select className="wk-select" value={collectionId} onChange={(e) => setCollectionId(e.target.value)}>
          {collections.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
          <option value="__new">+ New collection…</option>
        </select>
      </Field>
      {collectionId === '__new' && (
        <Field label="New collection name">
          <input className="wk-input" value={newName} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} />
        </Field>
      )}
      {!store.state.encryption && <p className="wk-note">Secure storage isn't available, so saved auth values are stored unencrypted.</p>}
      {error && <p className="wk-error">{error}</p>}
    </Modal>
  );
}
