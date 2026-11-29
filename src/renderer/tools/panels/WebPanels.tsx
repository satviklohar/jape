import { useCallback, useEffect, useRef, useState, type DragEvent, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { AlertTriangle, ArrowDown, ArrowUp, ExternalLink, MoreHorizontal, PanelRight, Pencil, Plus, RotateCw, Trash2, X } from 'lucide-react';
import { browser } from '../../bridge';
import { ErrorNote, Field, Modal, Spinner, toast } from '../../components';
import { useToolEvents } from '../tools';
import { MAX_NAME, MAX_PANELS, PANEL_SUGGESTIONS, faviconUrl, hostLabel, movedIds, type WebPanel } from '../../../panels/panels-logic';
import { errorMessage, panelsApi } from './api';
import './panels.css';

// Web panels: a drawer on the right with pinned web apps (chat, mail, music…) that stay alive
// while you browse. Every panel that has been opened keeps its <webview> mounted — hidden when
// another one is showing, or when the drawer is closed — so it stays signed in and live.
// Esc never closes the drawer: it's a persistent tool, closed with its own button or the shortcut.

const WIDTH_KEY = 'jape.panels.width';
const ACTIVE_KEY = 'jape.panels.active';
const MIN_WIDTH = 320;
const MAX_WIDTH = 720;
const DEFAULT_WIDTH = 400;

const clampWidth = (w: number) => Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, w)));
function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeStored(key: string, value: string | null) {
  try {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // storage unavailable: nothing is remembered, everything still works
  }
}

interface PanelStatus {
  loading: boolean;
  error: string | null;
  url: string;
  title: string;
}
const NO_STATUS: PanelStatus = {
  loading: false,
  error: null,
  url: '',
  title: '',
};
/** The parts of Electron's <webview> element this uses. */
interface WebviewEl extends HTMLElement {
  reload(): void;
  loadURL(url: string): Promise<void>;
}

export function WebPanels() {
  const [open, setOpen] = useState(false);
  const [started, setStarted] = useState(false); // opened at least once: from then on stays mounted
  const [panels, setPanels] = useState<WebPanel[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(() => readStored(ACTIVE_KEY));
  const [mounted, setMounted] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<WebPanel | null>(null);
  const [removing, setRemoving] = useState<WebPanel | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [width, setWidth] = useState(() => {
    const saved = Number(readStored(WIDTH_KEY));
    return Number.isFinite(saved) && saved > 0 ? clampWidth(saved) : DEFAULT_WIDTH;
  });
  const [dragging, setDragging] = useState(false);
  const [status, setStatus] = useState<Record<string, PanelStatus>>({});
  const views = useRef(new Map<string, WebviewEl>());

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setPanels(await panelsApi.list());
    } catch (err) {
      setLoadError(errorMessage(err));
    }
  }, []);

  // The Performance drawer opens in the same place: opening it closes this one.
  useToolEvents(
    'performance',
    useCallback(() => setOpen(false), []),
  );
  useToolEvents(
    'panels',
    useCallback(() => {
      setStarted(true);
      setOpen((o) => !o);
    }, []),
  );

  useEffect(() => {
    if (started && panels == null) load();
  }, [started, panels, load]);

  const active = panels?.find((p) => p.id === activeId) ?? panels?.[0] ?? null;
  const showAdd = !!panels && (adding || panels.length === 0);

  // Create a panel's webview the first time it's shown; after that it stays alive.
  useEffect(() => {
    if (open && active && !showAdd && !mounted.includes(active.id)) setMounted((m) => [...m, active.id]);
  }, [open, active, showAdd, mounted]);

  useEffect(() => {
    if (active) writeStored(ACTIVE_KEY, active.id);
  }, [active]);

  // Drop webviews (and their status) for panels that were removed.
  useEffect(() => {
    if (!panels) return;
    const ids = new Set(panels.map((p) => p.id));
    setMounted((m) => (m.every((id) => ids.has(id)) ? m : m.filter((id) => ids.has(id))));
  }, [panels]);

  const onStatus = useCallback((id: string, patch: Partial<PanelStatus>) => {
    setStatus((s) => ({ ...s, [id]: { ...NO_STATUS, ...s[id], ...patch } }));
  }, []);
  const register = useCallback((id: string, el: WebviewEl | null) => {
    if (el) views.current.set(id, el);
    else views.current.delete(id);
  }, []);

  const select = (id: string) => {
    setActiveId(id);
    setAdding(false);
    setMenuOpen(false);
  };

  // ---------- list changes ----------
  async function change(fn: () => Promise<WebPanel[]>, done?: string): Promise<WebPanel[] | null> {
    try {
      const next = await fn();
      setPanels(next);
      if (done) toast(done);
      return next;
    } catch (err) {
      toast(errorMessage(err));
      return null;
    }
  }

  async function add(input: { name: string; url: string }): Promise<void> {
    const before = new Set((panels ?? []).map((p) => p.id));
    const next = await panelsApi.add(input); // throws: shown by the add form
    setPanels(next);
    const created = next.find((p) => !before.has(p.id));
    if (created) {
      setActiveId(created.id);
      toast(`${created.name} pinned to Web panels`);
    }
    setAdding(false);
  }

  const move = (panel: WebPanel, delta: number) => {
    if (!panels) return;
    setMenuOpen(false);
    change(() => panelsApi.reorder(movedIds(panels, panel.id, delta)));
  };

  // Drag to reorder in the icon strip.
  const dragId = useRef<string | null>(null);
  const [dropId, setDropId] = useState<string | null>(null);
  const onDrop = (target: WebPanel) => (e: DragEvent) => {
    e.preventDefault();
    setDropId(null);
    const from = dragId.current;
    dragId.current = null;
    if (!panels || !from || from === target.id) return;
    const ids = panels.map((p) => p.id).filter((id) => id !== from);
    ids.splice(ids.indexOf(target.id) + (panels.findIndex((p) => p.id === from) < panels.findIndex((p) => p.id === target.id) ? 1 : 0), 0, from);
    change(() => panelsApi.reorder(ids));
  };

  // ---------- resizing (drag the left edge) ----------
  const resizeStart = (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = width;
    let latest = startWidth;
    setDragging(true);
    const onMove = (ev: PointerEvent) => {
      latest = clampWidth(startWidth + (startX - ev.clientX));
      setWidth(latest);
    };
    const onUp = () => {
      setDragging(false);
      writeStored(WIDTH_KEY, String(latest));
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('blur', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('blur', onUp);
  };
  const resizeKey = (e: ReactKeyboardEvent) => {
    const step = e.shiftKey ? 64 : 16;
    const next = e.key === 'ArrowLeft' ? width + step : e.key === 'ArrowRight' ? width - step : e.key === 'Home' ? DEFAULT_WIDTH : null;
    if (next == null) return;
    e.preventDefault();
    setWidth(clampWidth(next));
    writeStored(WIDTH_KEY, String(clampWidth(next)));
  };
  const resetWidth = () => {
    setWidth(DEFAULT_WIDTH);
    writeStored(WIDTH_KEY, String(DEFAULT_WIDTH));
  };

  if (!started) return null;

  const activeStatus = active ? status[active.id] : undefined;
  const currentUrl = active ? activeStatus?.url || active.url : '';
  const index = active && panels ? panels.findIndex((p) => p.id === active.id) : -1;

  return (
    <>
      <aside className={`wp-drawer ${open ? '' : 'closed'}`} style={{ width }} aria-label="Web panels" aria-hidden={!open} inert={!open}>
        <div
          className="wp-resize"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize web panels"
          aria-valuemin={MIN_WIDTH}
          aria-valuemax={MAX_WIDTH}
          aria-valuenow={width}
          tabIndex={0}
          title="Drag to resize · double-click to reset"
          onPointerDown={resizeStart}
          onDoubleClick={resetWidth}
          onKeyDown={resizeKey}
        />

        <nav className="wp-strip" aria-label="Pinned panels">
          {panels?.map((p) => (
            <button
              key={p.id}
              className={`wp-strip-item ${active?.id === p.id && !showAdd ? 'on' : ''} ${dropId === p.id ? 'drop' : ''}`}
              onClick={() => select(p.id)}
              title={p.name}
              aria-label={p.name}
              aria-current={active?.id === p.id && !showAdd ? 'page' : undefined}
              draggable
              onDragStart={(e) => {
                dragId.current = p.id;
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragOver={(e) => {
                if (!dragId.current) return;
                e.preventDefault();
                setDropId(p.id);
              }}
              onDragLeave={() => setDropId((d) => (d === p.id ? null : d))}
              onDragEnd={() => {
                dragId.current = null;
                setDropId(null);
              }}
              onDrop={onDrop(p)}
            >
              <PanelIcon panel={p} size={22} />
              {status[p.id]?.loading && mounted.includes(p.id) && <span className="wp-strip-busy" aria-hidden="true" />}
            </button>
          ))}
          {panels && panels.length < MAX_PANELS && (
            <button className={`wp-strip-item add ${showAdd ? 'on' : ''}`} onClick={() => setAdding(true)} title="Add a panel" aria-label="Add a panel">
              <Plus size={17} />
            </button>
          )}
        </nav>

        <section className="wp-main">
          {panels == null ? (
            <div className="wp-state">
              {loadError ? (
                <>
                  <ErrorNote error={`Couldn’t load your panels: ${loadError}`} />
                  <button className="wk-btn" onClick={load}>
                    <RotateCw size={14} /> Try again
                  </button>
                </>
              ) : (
                <Spinner label="Loading panels…" />
              )}
              <button className="wk-btn ghost icon wp-state-close" onClick={() => setOpen(false)} title="Close web panels" aria-label="Close web panels">
                <X size={15} />
              </button>
            </div>
          ) : (
            <>
              {active && !showAdd ? (
                <header className="wp-head">
                  <PanelIcon panel={active} size={18} />
                  <div className="wp-head-title">
                    <strong>{active.name}</strong>
                    <small>{hostLabel(currentUrl)}</small>
                  </div>
                  <button className="wk-btn ghost icon" onClick={() => views.current.get(active.id)?.reload()} title="Reload" aria-label="Reload">
                    <RotateCw size={14} />
                  </button>
                  <button className="wk-btn ghost icon" onClick={() => browser().openUrl(currentUrl, { newTab: true })} title="Open in a tab" aria-label="Open in a tab">
                    <ExternalLink size={14} />
                  </button>
                  <div className="wp-menu-wrap">
                    <button
                      className={`wk-btn ghost icon ${menuOpen ? 'pressed' : ''}`}
                      onClick={() => setMenuOpen((m) => !m)}
                      title="More"
                      aria-label="More"
                      aria-haspopup="menu"
                      aria-expanded={menuOpen}
                    >
                      <MoreHorizontal size={15} />
                    </button>
                    {menuOpen && (
                      <PanelMenu
                        onClose={() => setMenuOpen(false)}
                        items={[
                          {
                            icon: Pencil,
                            label: 'Edit name or address…',
                            run: () => setEditing(active),
                          },
                          {
                            icon: ArrowUp,
                            label: 'Move up',
                            run: () => move(active, -1),
                            disabled: index <= 0,
                          },
                          {
                            icon: ArrowDown,
                            label: 'Move down',
                            run: () => move(active, 1),
                            disabled: index < 0 || index >= panels.length - 1,
                          },
                          {
                            icon: Trash2,
                            label: 'Remove panel…',
                            run: () => setRemoving(active),
                            danger: true,
                          },
                        ]}
                      />
                    )}
                  </div>
                  <button className="wk-btn ghost icon" onClick={() => setOpen(false)} title="Close web panels" aria-label="Close web panels">
                    <X size={15} />
                  </button>
                  {activeStatus?.loading && <span className="wp-progress" aria-hidden="true" />}
                </header>
              ) : (
                <header className="wp-head">
                  <span className="wp-head-icon">
                    <PanelRight size={14} />
                  </span>
                  <div className="wp-head-title">
                    <strong>{panels.length ? 'Add a panel' : 'Web panels'}</strong>
                    <small>
                      {panels.length} of {MAX_PANELS} pinned
                    </small>
                  </div>
                  {panels.length > 0 && (
                    <button className="wk-btn small" onClick={() => setAdding(false)}>
                      Cancel
                    </button>
                  )}
                  <button className="wk-btn ghost icon" onClick={() => setOpen(false)} title="Close web panels" aria-label="Close web panels">
                    <X size={15} />
                  </button>
                </header>
              )}

              <div className="wp-views">
                {mounted.map((id) => {
                  const panel = panels.find((p) => p.id === id);
                  return panel ? <PanelView key={id} panel={panel} visible={!showAdd && active?.id === id} onStatus={onStatus} register={register} /> : null;
                })}
                {active && !showAdd && activeStatus?.error && (
                  <div className="wp-error">
                    <span className="wp-error-icon">
                      <AlertTriangle size={18} />
                    </span>
                    <strong>Couldn’t load {active.name}</strong>
                    <p>{activeStatus.error}</p>
                    <div className="wk-row">
                      <button className="wk-btn primary" onClick={() => views.current.get(active.id)?.reload()}>
                        <RotateCw size={14} /> Try again
                      </button>
                      <button className="wk-btn" onClick={() => browser().openUrl(currentUrl, { newTab: true })}>
                        <ExternalLink size={14} /> Open in a tab
                      </button>
                    </div>
                  </div>
                )}
                {showAdd && <AddPanel panels={panels} onAdd={add} />}
              </div>
            </>
          )}
        </section>
      </aside>
      {dragging && <div className="wp-drag-shield" />}
      {editing && <EditPanel panel={editing} onClose={() => setEditing(null)} onSaved={setPanels} />}
      {removing && (
        <Modal
          title={`Remove ${removing.name}?`}
          onClose={() => setRemoving(null)}
          footer={<RemoveFooter panel={removing} onDone={() => setRemoving(null)} onRemoved={setPanels} />}
        >
          <p className="wp-flat">The panel closes and leaves the strip. You stay signed in to {hostLabel(removing.url)}, so adding it again later is quick.</p>
        </Modal>
      )}
    </>
  );
}

// ---------- one panel's page ----------

function PanelView({
  panel,
  visible,
  onStatus,
  register,
}: {
  panel: WebPanel;
  visible: boolean;
  onStatus: (id: string, patch: Partial<PanelStatus>) => void;
  register: (id: string, el: WebviewEl | null) => void;
}) {
  const ref = useRef<HTMLElement | null>(null);
  const id = panel.id;

  useEffect(() => {
    const wv = ref.current as WebviewEl | null;
    if (!wv) return;
    register(id, wv);
    const isWeb = (u: unknown): u is string => typeof u === 'string' && /^https?:\/\//i.test(u);
    const events: [string, (e: Event & Record<string, unknown>) => void][] = [
      ['did-start-loading', () => onStatus(id, { loading: true, error: null })],
      ['did-stop-loading', () => onStatus(id, { loading: false })],
      ['did-navigate', (e) => isWeb(e.url) && onStatus(id, { url: e.url })],
      ['did-navigate-in-page', (e) => e.isMainFrame && isWeb(e.url) && onStatus(id, { url: e.url as string })],
      ['page-title-updated', (e) => onStatus(id, { title: String(e.title ?? '') })],
      [
        'did-fail-load',
        (e) => {
          // -3 is ERR_ABORTED: the load was replaced or stopped, not a failure.
          if (!e.isMainFrame || e.errorCode === -3) return;
          onStatus(id, {
            loading: false,
            error: String(e.errorDescription || 'The page didn’t load.'),
          });
        },
      ],
      [
        'render-process-gone',
        () =>
          onStatus(id, {
            loading: false,
            error: 'This panel stopped working.',
          }),
      ],
    ];
    for (const [name, fn] of events) wv.addEventListener(name, fn as EventListener);
    return () => {
      for (const [name, fn] of events) wv.removeEventListener(name, fn as EventListener);
      register(id, null);
    };
  }, [id, onStatus, register]);

  return <webview ref={ref} className={`wp-view ${visible ? 'on' : ''}`} src={panel.url} partition="persist:jape" allowpopups />;
}

// ---------- icons ----------

const LETTER_COLORS = ['#2563eb', '#7c3aed', '#db2777', '#ea580c', '#16a34a', '#0891b2', '#4f46e5', '#ca8a04'];

function PanelIcon({ panel, size }: { panel: { name: string; url: string }; size: number }) {
  const [failed, setFailed] = useState(false);
  const src = faviconUrl(panel.url);
  useEffect(() => setFailed(false), [src]);
  if (failed) {
    const letter = (panel.name.trim()[0] || hostLabel(panel.url)[0] || '?').toUpperCase();
    const color = LETTER_COLORS[[...panel.name].reduce((n, c) => n + c.charCodeAt(0), 0) % LETTER_COLORS.length];
    return (
      <span
        className="wp-letter"
        style={{
          width: size,
          height: size,
          fontSize: Math.round(size * 0.55),
          background: color,
        }}
        aria-hidden="true"
      >
        {letter}
      </span>
    );
  }
  return <img className="wp-favicon" src={src} width={size} height={size} alt="" draggable={false} onError={() => setFailed(true)} />;
}

// ---------- adding ----------

function AddPanel({ panels, onAdd }: { panels: WebPanel[]; onAdd: (input: { name: string; url: string }) => Promise<void> }) {
  const [busy, setBusy] = useState<string | null>(null); // suggestion url, or 'custom'
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const full = panels.length >= MAX_PANELS;
  const pinned = new Set(panels.map((p) => hostLabel(p.url)));
  const suggestions = PANEL_SUGGESTIONS.filter((s) => !pinned.has(hostLabel(s.url)));

  async function run(key: string, input: { name: string; url: string }) {
    setBusy(key);
    setError(null);
    try {
      await onAdd(input);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(null);
    }
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (url.trim()) run('custom', { name, url });
  };

  return (
    <div className="wp-add">
      {!panels.length && (
        <div className="wp-intro">
          <span className="wp-intro-icon">
            <PanelRight size={18} />
          </span>
          <strong>Keep web apps on the side</strong>
          <p>Pin chat, mail, calendar or music here. Panels stay open and signed in while you browse, so messages keep coming in.</p>
        </div>
      )}
      {full ? (
        <p className="wk-note wp-flat">You’ve pinned the maximum of {MAX_PANELS} panels. Remove one to add another.</p>
      ) : (
        <>
          {suggestions.length > 0 && (
            <div className="wk-field">
              <span className="wk-label">Suggestions</span>
              <div className="wp-suggest">
                {suggestions.map((s) => (
                  <button key={s.url} className="wp-suggest-item" onClick={() => run(s.url, s)} disabled={!!busy} title={`Pin ${s.name} (${hostLabel(s.url)})`}>
                    {busy === s.url ? <Spinner /> : <PanelIcon panel={s} size={18} />}
                    <span>
                      <strong>{s.name}</strong>
                      <small>{hostLabel(s.url)}</small>
                    </span>
                    <Plus size={14} className="wp-suggest-plus" />
                  </button>
                ))}
              </div>
            </div>
          )}

          <form className="wp-custom" onSubmit={submit}>
            <span className="wk-label">Add any site</span>
            <Field label="Address">
              <input
                className="wk-input"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="e.g. app.linear.app"
                spellCheck={false}
                autoCapitalize="off"
                disabled={!!busy}
              />
            </Field>
            <Field label="Name" hint="Optional — the site’s address is used if you leave it empty.">
              <input className="wk-input" value={name} onChange={(e) => setName(e.target.value)} maxLength={MAX_NAME} placeholder="e.g. Linear" disabled={!!busy} />
            </Field>
            <div className="wk-row end">
              <button className="wk-btn primary" type="submit" disabled={!!busy || !url.trim()}>
                {busy === 'custom' ? <Spinner /> : <Plus size={14} />} Add panel
              </button>
            </div>
          </form>
        </>
      )}
      <ErrorNote error={error} />
    </div>
  );
}

// ---------- editing / removing ----------

function EditPanel({ panel, onClose, onSaved }: { panel: WebPanel; onClose: () => void; onSaved: (list: WebPanel[]) => void }) {
  const [name, setName] = useState(panel.name);
  const [url, setUrl] = useState(panel.url);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e?: FormEvent) {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onSaved(await panelsApi.update(panel.id, { name, url }));
      toast('Panel saved');
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Edit panel"
      onClose={onClose}
      footer={
        <>
          <button className="wk-btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="wk-btn primary" onClick={() => save()} disabled={busy || !url.trim()}>
            {busy && <Spinner />} Save
          </button>
        </>
      }
    >
      <form className="wk-stack" onSubmit={save}>
        <Field label="Name">
          <input className="wk-input" value={name} onChange={(e) => setName(e.target.value)} maxLength={MAX_NAME} autoFocus />
        </Field>
        <Field label="Address" hint="Changing it loads the new address in the panel.">
          <input className="wk-input" value={url} onChange={(e) => setUrl(e.target.value)} spellCheck={false} autoCapitalize="off" />
        </Field>
        <button type="submit" hidden />
      </form>
      <ErrorNote error={error} />
    </Modal>
  );
}

function RemoveFooter({ panel, onDone, onRemoved }: { panel: WebPanel; onDone: () => void; onRemoved: (list: WebPanel[]) => void }) {
  const [busy, setBusy] = useState(false);
  async function remove() {
    setBusy(true);
    try {
      onRemoved(await panelsApi.remove(panel.id));
      toast(`${panel.name} removed`);
      onDone();
    } catch (err) {
      toast(errorMessage(err));
      setBusy(false);
    }
  }
  return (
    <>
      <button className="wk-btn" onClick={onDone} disabled={busy} autoFocus>
        Cancel
      </button>
      <button className="wk-btn primary wp-danger" onClick={remove} disabled={busy}>
        {busy && <Spinner />} Remove
      </button>
    </>
  );
}

// ---------- small menu ----------

function PanelMenu({
  items,
  onClose,
}: {
  items: {
    icon: typeof Pencil;
    label: string;
    run: () => void;
    disabled?: boolean;
    danger?: boolean;
  }[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.parentElement?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('blur', onClose); // clicking into a page (a webview) blurs the UI
    ref.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);
  return (
    <div className="wp-menu" role="menu" ref={ref}>
      {items.map((item) => (
        <button
          key={item.label}
          role="menuitem"
          className={item.danger ? 'danger' : ''}
          disabled={item.disabled}
          onClick={() => {
            onClose();
            item.run();
          }}
        >
          <item.icon size={14} />
          {item.label}
        </button>
      ))}
    </div>
  );
}
