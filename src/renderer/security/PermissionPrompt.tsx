import { useCallback, useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { onEvent } from '../bridge';
import { Spinner } from '../components';
import { isOneShot, type Decision, type PermissionRequestPayload } from '../../security/permissions-kinds';
import { useActivePage, useAnchor } from './anchor';
import { errorMessage, hostOf, sec } from './api';
import { KindIcon, kindText } from './kinds';
import './security.css';

const WIDTH = 340;

/**
 * "example.com wants to · Use your camera" — shown under the address bar when the page in the
 * active tab asks for something. Requests from other tabs wait until that tab is showing; main
 * refuses any request that isn't answered within a minute, or whose page navigates or closes.
 */
export function PermissionPrompt() {
  const [queue, setQueue] = useState<PermissionRequestPayload[]>([]);
  const page = useActivePage();

  useEffect(() => {
    const add = (p: PermissionRequestPayload) => setQueue((q) => (q.some((x) => x.id === p.id) ? q : [...q, p]));
    const offRequest = onEvent<PermissionRequestPayload>('sec:permissionRequest', add);
    const offResolved = onEvent<{ id: string }>('sec:permissionResolved', ({ id }) => setQueue((q) => q.filter((x) => x.id !== id)));
    // Requests made before this mounted (or while the UI reloaded).
    sec
      .pending()
      .then((list) => list.forEach(add))
      .catch(() => {});
    return () => {
      offRequest();
      offResolved();
    };
  }, []);

  const gone = useCallback((id: string) => setQueue((q) => q.filter((x) => x.id !== id)), []);
  const current = page.covered ? undefined : queue.find((p) => p.wcId === page.wcId);
  const waiting = current ? queue.filter((p) => p.wcId === page.wcId).length - 1 : 0;
  return current ? <Prompt key={current.id} request={current} waiting={waiting} onGone={gone} /> : null;
}

function Prompt({ request, waiting, onGone }: { request: PermissionRequestPayload; waiting: number; onGone: (id: string) => void }) {
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState<Decision | null>(null);
  const [error, setError] = useState<string | null>(null);
  const anchor = useAnchor(true, WIDTH);
  const host = hostOf(request.origin);
  const oneShot = request.kinds.some(isOneShot);

  // Main gives up after a minute; hide at the same moment even if that message is missed.
  useEffect(() => {
    const t = setTimeout(() => onGone(request.id), Math.max(0, request.expiresAt - Date.now()) + 1000);
    return () => clearTimeout(t);
  }, [request, onGone]);

  async function answer(decision: Decision, keep: boolean) {
    setBusy(decision);
    setError(null);
    try {
      // In a private window "remember" lasts only as long as the window (main keeps it in memory).
      await sec.answer(request.id, decision, request.isPrivate ? true : keep);
      onGone(request.id); // answered, or already gone (timed out / page navigated)
    } catch (err) {
      setError(errorMessage(err));
      setBusy(null);
    }
  }
  const dismiss = () => answer('block', false);

  return (
    <div
      className={`sec-prompt ${request.isPrivate ? 'is-private' : ''}`}
      style={{ left: anchor.left, top: anchor.top }}
      role="dialog"
      aria-live="polite"
      aria-label={`${host} is asking for permission`}
      onKeyDown={(e) => e.key === 'Escape' && !busy && dismiss()}
    >
      <header>
        <p>
          <strong>{host}</strong> wants to
        </p>
        <button className="wk-btn ghost icon" aria-label="Not now (blocks this time)" title="Not now" onClick={dismiss} disabled={!!busy}>
          <X size={15} />
        </button>
      </header>
      <ul>
        {request.kinds.map((kind) => (
          <li key={kind}>
            <span className="sec-kind-icon">
              <KindIcon kind={kind} />
            </span>
            {kindText(kind).wants}
          </li>
        ))}
      </ul>
      {request.embeddedOrigin && <p className="wk-small wk-muted">Asked by {hostOf(request.embeddedOrigin)}, which is embedded in this page.</p>}
      {oneShot && <p className="wk-small wk-muted">Jape asks every time before a site sees your screen or edits files.</p>}
      {request.isPrivate ? (
        <p className="wk-small wk-muted">Your choice lasts until you close this private window.</p>
      ) : (
        <label className="wk-check wk-small">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} disabled={!!busy} />
          Remember for this site
        </label>
      )}
      {error && <p className="wk-error">{error}</p>}
      <footer>
        {waiting > 0 && <span className="sec-more">+{waiting} more</span>}
        <span className="wk-spacer" />
        <button className="wk-btn" onClick={() => answer('block', remember)} disabled={!!busy}>
          {busy === 'block' ? <Spinner /> : 'Block'}
        </button>
        <button className="wk-btn primary" onClick={() => answer('allow', remember)} disabled={!!busy}>
          {busy === 'allow' ? <Spinner /> : 'Allow'}
        </button>
      </footer>
    </div>
  );
}
