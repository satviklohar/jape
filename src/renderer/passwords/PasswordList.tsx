import { useEffect, useMemo, useRef, useState } from 'react';
import { Ban, Copy, Eye, EyeOff, Import, KeyRound, MousePointerClick, Pencil, Plus, Search, ShieldCheck, Trash2, User } from 'lucide-react';
import type { LoginSummary, VaultState } from '../../passwords/types';
import { Card, copyText, EmptyState, ErrorNote, Modal, Spinner, toast } from '../components';
import { hostOf, isInsecure, pw, timeAgo } from './api';
import { LoginModal } from './LoginModal';

/** How long a revealed password stays visible. */
const REVEAL_MS = 30 * 1000;

export function PasswordList({ state, reload, onImport }: { state: VaultState; reload: () => void; onImport: () => void }) {
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<LoginSummary | 'new' | null>(null);
  const [deleting, setDeleting] = useState<LoginSummary | null>(null);
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  // Hide revealed passwords when leaving the screen.
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const hide = (id: string) => {
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    setRevealed(({ [id]: _gone, ...rest }) => rest);
  };

  async function run(key: string, fn: () => Promise<void>) {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  }

  const reveal = (login: LoginSummary) =>
    run(`reveal:${login.id}`, async () => {
      if (revealed[login.id] !== undefined) return hide(login.id);
      const password = await pw.reveal(login.id);
      setRevealed((r) => ({ ...r, [login.id]: password }));
      timers.current.set(login.id, setTimeout(() => hide(login.id), REVEAL_MS));
    });

  const copyPassword = (login: LoginSummary) =>
    run(`copy:${login.id}`, async () => {
      const { clearsInSeconds } = await pw.copyPassword(login.id);
      toast(`Password copied. It will be cleared from the clipboard in ${clearsInSeconds} seconds.`);
    });

  const fill = (login: LoginSummary) =>
    run(`fill:${login.id}`, async () => {
      const { ok } = await pw.fillOnPage(login.id);
      toast(ok ? `Filled on the open ${hostOf(login.origin)} login page` : `Open the ${hostOf(login.origin)} login page in a tab first, then try again.`);
    });

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return state.logins;
    return state.logins.filter((l) => l.origin.toLowerCase().includes(q) || l.username.toLowerCase().includes(q));
  }, [state.logins, query]);

  return (
    <div className="wk-stack">
      {!state.encryption && (
        <p className="wk-error" role="alert">
          Secure storage (the macOS Keychain) isn't available to Jape right now, so passwords can't be saved or shown. Jape never stores passwords unencrypted.
        </p>
      )}
      {state.warnings.map((w) => (
        <p key={w} className="wk-note pw-warning">
          {w}
        </p>
      ))}
      <ErrorNote error={error} />

      <Card
        title={
          <>
            Saved passwords <span className="wk-count">{state.logins.length}</span>
          </>
        }
        actions={
          <div className="wk-row">
            {state.logins.length > 0 && (
              <label className="pw-search">
                <Search size={14} />
                <input className="wk-input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search sites and usernames" aria-label="Search passwords" />
              </label>
            )}
            <button className="wk-btn primary" disabled={!state.encryption} onClick={() => setEditing('new')}>
              <Plus size={14} /> Add
            </button>
          </div>
        }
      >
        {state.logins.length === 0 ? (
          <EmptyState
            icon={KeyRound}
            title="No saved passwords yet"
            text="When you sign in to a site, Jape offers to save the password. You can also add one by hand or bring your passwords over from Chrome."
            action={
              <div className="wk-row">
                <button className="wk-btn" onClick={onImport}>
                  <Import size={14} /> Import from Chrome
                </button>
                <button className="wk-btn" disabled={!state.encryption} onClick={() => setEditing('new')}>
                  <Plus size={14} /> Add password
                </button>
              </div>
            }
          />
        ) : filtered.length === 0 ? (
          <EmptyState icon={Search} title="No matches" text={`No saved password matches “${query.trim()}”.`} />
        ) : (
          <div className="pw-table-wrap">
            <table className="wk-table pw-table">
              <thead>
                <tr>
                  <th>Site</th>
                  <th>Username</th>
                  <th>Password</th>
                  <th>Last used</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {filtered.map((l) => {
                  const shown = revealed[l.id];
                  return (
                    <tr key={l.id}>
                      <td>
                        <div className="pw-site">
                          <strong title={l.origin}>{hostOf(l.origin)}</strong>
                          {isInsecure(l.origin) && (
                            <span className="wk-badge amber" title="Jape only fills passwords on secure (https) pages">
                              Not secure
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="pw-user">{l.username || <span className="wk-muted">No username</span>}</td>
                      <td className="pw-secret">
                        <span className={shown !== undefined ? 'wk-mono' : 'pw-dots'}>{shown !== undefined ? shown : '••••••••••'}</span>
                      </td>
                      <td className="wk-muted" title={l.lastUsedAt ? new Date(l.lastUsedAt).toLocaleString() : undefined}>
                        {timeAgo(l.lastUsedAt)}
                      </td>
                      <td>
                        <div className="pw-actions">
                          <button className="wk-btn ghost icon" title={shown !== undefined ? 'Hide password' : 'Show password'} aria-label={shown !== undefined ? 'Hide password' : 'Show password'} disabled={busy === `reveal:${l.id}`} onClick={() => reveal(l)}>
                            {shown !== undefined ? <EyeOff size={15} /> : <Eye size={15} />}
                          </button>
                          <button className="wk-btn ghost icon" title="Copy username" aria-label="Copy username" disabled={!l.username} onClick={() => copyText(l.username, 'Username copied')}>
                            <User size={15} />
                          </button>
                          <button className="wk-btn ghost icon" title="Copy password" aria-label="Copy password" disabled={busy === `copy:${l.id}`} onClick={() => copyPassword(l)}>
                            <Copy size={15} />
                          </button>
                          {!isInsecure(l.origin) && (
                            <button className="wk-btn ghost icon" title="Fill on the open login page" aria-label="Fill on the open login page" disabled={busy === `fill:${l.id}`} onClick={() => fill(l)}>
                              <MousePointerClick size={15} />
                            </button>
                          )}
                          <button className="wk-btn ghost icon" title="Edit" aria-label="Edit" onClick={() => setEditing(l)}>
                            <Pencil size={15} />
                          </button>
                          <button className="wk-btn ghost icon danger" title="Delete" aria-label="Delete" onClick={() => setDeleting(l)}>
                            <Trash2 size={15} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card
        title={
          <>
            Never saved <span className="wk-count">{state.never.length}</span>
          </>
        }
      >
        {state.never.length === 0 ? (
          <p className="wk-muted wk-small pw-flat">Sites where you choose “Never for this site” are listed here. Jape won't offer to save passwords on them.</p>
        ) : (
          <ul className="pw-never">
            {state.never.map((n) => (
              <li key={n.origin}>
                <Ban size={14} className="wk-muted" />
                <span title={n.origin}>{hostOf(n.origin)}</span>
                <button
                  className="wk-btn small"
                  disabled={busy === `never:${n.origin}`}
                  onClick={() =>
                    run(`never:${n.origin}`, async () => {
                      await pw.removeNever(n.origin);
                      reload();
                    })
                  }
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <div className="wk-note pw-protect">
        <ShieldCheck size={16} />
        <div>
          <strong>How your passwords are protected</strong>
          <p>
            Passwords are encrypted with a key kept in your macOS Keychain and stored only on this Mac. Web pages never see Jape's password list: a password is filled only into a visible login form on the exact site it was saved for (https, or a site on this computer) — never into embedded frames, and never in private windows. Jape doesn't offer to save passwords in private windows. Copied passwords are cleared from the clipboard after 45 seconds.
          </p>
        </div>
      </div>

      {editing && (
        <LoginModal
          login={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            if (editing !== 'new') hide(editing.id);
            toast(editing === 'new' ? 'Password added' : 'Password updated');
            setEditing(null);
            reload();
          }}
        />
      )}
      {deleting && (
        <DeleteModal
          login={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            hide(deleting.id);
            setDeleting(null);
            toast('Password deleted');
            reload();
          }}
        />
      )}
    </div>
  );
}

function DeleteModal({ login, onClose, onDeleted }: { login: LoginSummary; onClose: () => void; onDeleted: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <Modal
      title="Delete password?"
      onClose={onClose}
      footer={
        <>
          <button className="wk-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="wk-btn primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await pw.remove(login.id);
                onDeleted();
              } catch (err) {
                setError(err);
                setBusy(false);
              }
            }}
          >
            {busy ? <Spinner /> : 'Delete'}
          </button>
        </>
      }
    >
      <p className="pw-flat">
        The password for <strong>{login.username || 'no username'}</strong> on <strong>{hostOf(login.origin)}</strong> will be removed from Jape. This can't be undone. Your account on the site isn't affected.
      </p>
      <ErrorNote error={error} />
    </Modal>
  );
}

export const PasswordsLoading = () => (
  <div className="pw-loading">
    <Spinner label="Unlocking your passwords…" />
  </div>
);
