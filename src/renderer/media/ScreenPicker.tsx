import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppWindow, Monitor, MonitorUp, RotateCw, Settings, ShieldAlert, VolumeX, X } from 'lucide-react';
import { invoke, onEvent } from '../bridge';
import { EmptyState, ErrorNote, Spinner, toast } from '../components';
import { hostOfOrigin, type PickRequestPayload, type PickResolvedPayload, type PickSource, type SourceKind } from '../../media/screen-share-logic';
import './media.css';

// "meet.jit.si wants to share your screen" — the picker a page gets from getDisplayMedia(), after
// Jape's site permission prompt allowed screen sharing. Main (src/media/screen-share.ts) lists
// screens and windows; nothing is shared until the user picks one and presses Share. Main refuses
// the request after two minutes, or when the page navigates or closes.

function errorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? 'Something went wrong.');
  return raw.replace(/^Error invoking remote method '[^']+':\s*/, '').replace(/^Error:\s*/, '');
}

export function ScreenPicker() {
  const [queue, setQueue] = useState<PickRequestPayload[]>([]);

  useEffect(() => {
    const upsert = (p: PickRequestPayload) =>
      setQueue((q) => {
        const i = q.findIndex((x) => x.id === p.id);
        if (i < 0) return [...q, p];
        const next = [...q];
        next[i] = p;
        return next;
      });
    const offRequest = onEvent<PickRequestPayload>('media:pickRequest', upsert);
    const offResolved = onEvent<PickResolvedPayload>('media:pickResolved', ({ id }) => setQueue((q) => q.filter((x) => x.id !== id)));
    // Requests made before this mounted (or while the UI reloaded).
    invoke<PickRequestPayload[]>('media:pending')
      .then((list) => list.forEach(upsert))
      .catch(() => {});
    return () => {
      offRequest();
      offResolved();
    };
  }, []);

  const gone = useCallback((id: string) => setQueue((q) => q.filter((x) => x.id !== id)), []);
  const current = queue[0];
  return current ? <Picker key={current.id} request={current} onGone={gone} /> : null;
}

function Picker({ request, onGone }: { request: PickRequestPayload; onGone: (id: string) => void }) {
  const [tab, setTab] = useState<SourceKind>('screen');
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState<'share' | 'cancel' | 'refresh' | 'settings' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const host = hostOfOrigin(request.origin);
  const needsAccess = !request.loading && request.screenAccess !== 'granted';

  const screens = useMemo(() => request.sources.filter((s) => s.kind === 'screen'), [request.sources]);
  const windows = useMemo(() => request.sources.filter((s) => s.kind === 'window'), [request.sources]);
  const shown = tab === 'screen' ? screens : windows;
  const chosen = request.sources.find((s) => s.id === selected) ?? null;

  // A single screen is the obvious choice; keep the selection only while that source still exists.
  useEffect(() => {
    if (selected && !request.sources.some((s) => s.id === selected)) setSelected(null);
    else if (!selected && tab === 'screen' && screens.length === 1) setSelected(screens[0].id);
  }, [request.sources, selected, tab, screens]);

  // Take focus away from the page so Esc and Tab reach the picker.
  useEffect(() => {
    dialog.current?.focus();
  }, []);

  // Main gives up after two minutes; hide at the same moment even if that message is missed.
  useEffect(() => {
    const t = setTimeout(() => onGone(request.id), Math.max(0, request.expiresAt - Date.now()) + 1000);
    return () => clearTimeout(t);
  }, [request.id, request.expiresAt, onGone]);

  const cancel = useCallback(async () => {
    setBusy('cancel');
    try {
      await invoke('media:pick', request.id, null);
    } catch {
      // already ended
    }
    onGone(request.id);
  }, [request.id, onGone]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        cancel();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [cancel]);

  async function share(source: PickSource | null = chosen) {
    if (!source || busy) return;
    setBusy('share');
    setError(null);
    try {
      const ok = await invoke<boolean>('media:pick', request.id, source.id);
      if (!ok) {
        setError('Jape couldn’t share that. Refresh the list and try again.');
        setBusy(null);
        return;
      }
      toast(`Sharing ${source.kind === 'screen' ? 'your screen' : `“${source.name}”`} with ${host}`);
      onGone(request.id);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(null);
    }
  }

  async function refresh() {
    setBusy('refresh');
    setError(null);
    try {
      const ok = await invoke<boolean>('media:refresh', request.id);
      if (!ok) onGone(request.id);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function openSettings() {
    setBusy('settings');
    try {
      const ok = await invoke<boolean>('media:openScreenSettings');
      if (!ok) setError('Open your system settings and allow Jape to record the screen.');
    } catch (err) {
      setError(`Couldn’t open System Settings: ${errorMessage(err)}`);
    } finally {
      setBusy(null);
    }
  }

  const isMac = request.platform === 'darwin';

  return (
    <div className="wk-modal-backdrop sp-backdrop">
      <div ref={dialog} className="wk-modal wide sp-modal" role="dialog" aria-modal="true" aria-labelledby="sp-title" tabIndex={-1}>
        <header className="sp-head">
          <span className="sp-head-icon">
            <MonitorUp size={16} />
          </span>
          <div className="sp-head-text">
            <h2 id="sp-title">
              <strong>{host}</strong> wants to share your screen
            </h2>
            <p>
              {request.embeddedOrigin ? `Asked by ${hostOfOrigin(request.embeddedOrigin)}, embedded in this page. ` : ''}
              Choose what the site can see. You can stop sharing from the page at any time.
            </p>
          </div>
          <button className="wk-btn ghost icon" onClick={cancel} disabled={busy === 'share'} aria-label="Cancel" title="Cancel (Esc)">
            <X size={15} />
          </button>
        </header>

        {needsAccess ? (
          <AccessHelp appName={request.appName} isMac={isMac} busy={busy} onOpen={openSettings} onCheck={refresh} />
        ) : (
          <>
            <nav className="wk-tabs sp-tabs" role="tablist" aria-label="What to share">
              {(
                [
                  ['screen', 'Entire screen', screens.length],
                  ['window', 'Window', windows.length],
                ] as const
              ).map(([id, label, count]) => (
                <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>
                  {id === 'screen' ? <Monitor size={14} /> : <AppWindow size={14} />}
                  {label}
                  {!request.loading && <span className="wk-count">{count}</span>}
                </button>
              ))}
              <span className="wk-spacer" />
              <button className="sp-refresh" onClick={refresh} disabled={!!busy || request.loading} title="Look for screens and windows again">
                <RotateCw size={13} className={busy === 'refresh' ? 'sp-spin' : ''} /> Refresh
              </button>
            </nav>

            <div className="sp-body" role="tabpanel">
              {request.loading ? (
                <div className="sp-grid" aria-busy="true">
                  {Array.from({ length: tab === 'screen' ? 2 : 6 }, (_, i) => (
                    <div key={i} className="sp-tile skeleton" aria-hidden="true">
                      <span className="sp-thumb" />
                      <span className="sp-name">&nbsp;</span>
                    </div>
                  ))}
                  <span className="sp-loading">
                    <Spinner label="Looking for screens and windows…" />
                  </span>
                </div>
              ) : request.error ? (
                <div className="sp-state">
                  <ErrorNote error={request.error} />
                  <button className="wk-btn" onClick={refresh} disabled={!!busy}>
                    <RotateCw size={14} /> Try again
                  </button>
                </div>
              ) : shown.length === 0 ? (
                <EmptyState
                  icon={tab === 'screen' ? Monitor : AppWindow}
                  title={tab === 'screen' ? 'No screens found' : 'No other windows are open'}
                  text={tab === 'screen' ? 'Jape couldn’t find a screen to share. Try Refresh.' : 'Open the app you want to share, then press Refresh. Jape’s own windows aren’t listed.'}
                />
              ) : (
                <div className="sp-grid" role="listbox" aria-label={tab === 'screen' ? 'Screens' : 'Windows'}>
                  {shown.map((s) => (
                    <button
                      key={s.id}
                      role="option"
                      aria-selected={s.id === selected}
                      className={`sp-tile ${s.id === selected ? 'on' : ''}`}
                      onClick={() => setSelected(s.id)}
                      onDoubleClick={() => share(s)}
                      title={s.name}
                    >
                      <span className="sp-thumb">
                        {s.thumbnail ? <img src={s.thumbnail} alt="" draggable={false} /> : s.kind === 'screen' ? <Monitor size={22} /> : <AppWindow size={22} />}
                      </span>
                      <span className="sp-name">
                        {s.appIcon && <img className="sp-app-icon" src={s.appIcon} alt="" />}
                        <span>{s.name}</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </>
        )}

        {error && (
          <div className="sp-error">
            <ErrorNote error={error} />
          </div>
        )}

        <footer className="wk-modal-foot sp-foot">
          <span className="sp-note">
            {request.audioRequested ? <VolumeX size={13} /> : null}
            {isMac
              ? request.audioRequested
                ? 'The site asked for sound too, but macOS doesn’t let apps share system audio. Only the picture is shared.'
                : 'Only the picture is shared — macOS doesn’t let apps share system audio.'
              : 'Only the picture is shared, not sound.'}
          </span>
          <button className="wk-btn" onClick={cancel} disabled={busy === 'share' || busy === 'cancel'}>
            Cancel
          </button>
          <button className="wk-btn primary" onClick={() => share()} disabled={!chosen || !!busy || request.loading || needsAccess}>
            {busy === 'share' ? <Spinner /> : 'Share'}
          </button>
        </footer>
      </div>
    </div>
  );
}

function AccessHelp({
  appName,
  isMac,
  busy,
  onOpen,
  onCheck,
}: {
  appName: string;
  isMac: boolean;
  busy: string | null;
  onOpen: () => void;
  onCheck: () => void;
}) {
  return (
    <div className="sp-access">
      <span className="sp-access-icon">
        <ShieldAlert size={20} />
      </span>
      <strong>Allow {appName} to record your screen</strong>
      {isMac ? (
        <>
          <p>macOS only lets apps share your screen or windows with your permission. To turn it on:</p>
          <ol>
            <li>
              Open <b>System Settings</b> → <b>Privacy &amp; Security</b> → <b>Screen Recording</b>.
            </li>
            <li>
              Turn on <b>{appName}</b>.
            </li>
            <li>Quit and reopen Jape when macOS asks, then share again.</li>
          </ol>
          <div className="wk-row">
            <button className="wk-btn primary" onClick={onOpen} disabled={!!busy}>
              {busy === 'settings' ? <Spinner /> : <Settings size={14} />} Open System Settings
            </button>
            <button className="wk-btn" onClick={onCheck} disabled={!!busy}>
              {busy === 'refresh' ? <Spinner /> : <RotateCw size={14} />} Check again
            </button>
          </div>
        </>
      ) : (
        <>
          <p>Your system didn’t let Jape capture the screen. Check your system’s privacy settings, then try again.</p>
          <button className="wk-btn" onClick={onCheck} disabled={!!busy}>
            <RotateCw size={14} /> Check again
          </button>
        </>
      )}
    </div>
  );
}
