import { useEffect, useState } from 'react';
import { KeyRound, X } from 'lucide-react';
import type { SaveOffer } from '../../passwords/types';
import { onEvent } from '../bridge';
import { Spinner, toast } from '../components';
import { errorMessage, hostOf, pw } from './api';
import './passwords.css';

/**
 * "Save password for example.com?" — shown over the browser when a page logged in with a new or
 * changed password. The password itself stays in the main process; this only knows the offer id.
 */
export function SavePrompt() {
  const [offer, setOffer] = useState<SaveOffer | null>(null);
  const [username, setUsername] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const offOffer = onEvent<SaveOffer>('pw:offer', (o) => {
      setOffer(o);
      setUsername(o.username);
      setError(null);
      setBusy(false);
    });
    const offFilled = onEvent<{ origin: string; username: string; count: number }>('pw:filled', (f) =>
      toast(`Filled ${f.username || 'your login'} · ${f.count} accounts are saved for ${hostOf(f.origin)}. Pick another in Passwords.`),
    );
    return () => {
      offOffer();
      offFilled();
    };
  }, []);

  // Main forgets the credentials after a while; hide the prompt then too.
  useEffect(() => {
    if (!offer) return;
    const t = setTimeout(() => setOffer((o) => (o === offer ? null : o)), offer.expiresIn);
    return () => clearTimeout(t);
  }, [offer]);

  if (!offer) return null;
  const host = hostOf(offer.origin);
  const update = offer.kind === 'update';

  async function answer(fn: () => Promise<unknown>, done?: string) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      setOffer(null);
      if (done) toast(done);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  const dismiss = () => answer(() => pw.offerDismiss(offer.id));

  return (
    <div className="pw-prompt" role="dialog" aria-label={update ? 'Update password' : 'Save password'} onKeyDown={(e) => e.key === 'Escape' && dismiss()}>
      <header>
        <span className="pw-prompt-icon">
          <KeyRound size={15} />
        </span>
        <strong>
          {update ? 'Update password' : 'Save password'} for {host}?
        </strong>
        <button className="wk-btn ghost icon" aria-label="Not now" title="Not now" onClick={dismiss} disabled={busy}>
          <X size={15} />
        </button>
      </header>
      <label className="wk-field">
        <span className="wk-label">Username</span>
        <input className="wk-input" value={username} onChange={(e) => setUsername(e.target.value)} disabled={busy || update} placeholder="No username" spellCheck={false} />
      </label>
      <p className="wk-muted wk-small">{update ? 'You signed in with a new password. Replace the saved one?' : 'Encrypted with your macOS Keychain and filled in next time you visit.'}</p>
      {error && <p className="wk-error">{error}</p>}
      <footer>
        {!update && (
          <button className="wk-btn ghost" disabled={busy} onClick={() => answer(() => pw.offerNever(offer.id), `Jape won't offer to save passwords on ${host}`)}>
            Never for this site
          </button>
        )}
        <span className="wk-spacer" />
        <button className="wk-btn" disabled={busy} onClick={dismiss}>
          Not now
        </button>
        <button className="wk-btn primary" disabled={busy} onClick={() => answer(() => pw.offerSave(offer.id, username), update ? 'Password updated' : 'Password saved')}>
          {busy ? <Spinner /> : update ? 'Update' : 'Save'}
        </button>
      </footer>
    </div>
  );
}
