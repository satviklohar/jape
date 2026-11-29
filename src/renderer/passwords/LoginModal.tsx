import { useState } from 'react';
import { Eye, EyeOff, Wand2 } from 'lucide-react';
import type { LoginSummary } from '../../passwords/types';
import { ErrorNote, Field, Modal, Spinner } from '../components';
import { generatePassword, pw } from './api';

/** Add a login by hand, or edit one (leaving the password empty keeps the saved one). */
export function LoginModal({ login, onClose, onSaved }: { login: LoginSummary | null; onClose: () => void; onSaved: () => void }) {
  const editing = !!login;
  const [origin, setOrigin] = useState(login?.origin ?? '');
  const [username, setUsername] = useState(login?.username ?? '');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const canSave = !busy && origin.trim() !== '' && (editing || password !== '');

  async function save() {
    if (!canSave) return;
    setBusy(true);
    setError(null);
    try {
      if (login) await pw.update(login.id, { origin, username, password });
      else await pw.add({ origin, username, password });
      onSaved();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  return (
    <Modal
      title={editing ? 'Edit password' : 'Add password'}
      onClose={onClose}
      footer={
        <>
          <button className="wk-btn" onClick={onClose}>
            Cancel
          </button>
          <button className="wk-btn primary" disabled={!canSave} onClick={save}>
            {busy ? <Spinner /> : editing ? 'Save changes' : 'Add password'}
          </button>
        </>
      }
    >
      <form
        className="wk-stack"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <Field label="Website" hint="The exact site you sign in on, e.g. accounts.example.com. Passwords are only filled on that site.">
          <input className="wk-input" value={origin} onChange={(e) => setOrigin(e.target.value)} placeholder="example.com" autoFocus={!editing} spellCheck={false} autoComplete="off" />
        </Field>
        <Field label="Username or email">
          <input className="wk-input" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Optional" spellCheck={false} autoComplete="off" />
        </Field>
        <Field label="Password" hint={editing ? 'Leave empty to keep the current password.' : undefined}>
          <div className="pw-input-row">
            <input
              className="wk-input wk-mono"
              type={show ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={editing ? 'Unchanged' : ''}
              spellCheck={false}
              autoComplete="new-password"
            />
            <button type="button" className="wk-btn icon" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'} title={show ? 'Hide' : 'Show'}>
              {show ? <EyeOff size={15} /> : <Eye size={15} />}
            </button>
            <button
              type="button"
              className="wk-btn"
              onClick={() => {
                setPassword(generatePassword());
                setShow(true);
              }}
              title="Generate a strong password"
            >
              <Wand2 size={14} /> Generate
            </button>
          </div>
        </Field>
        <button type="submit" hidden />
        <ErrorNote error={error} />
      </form>
    </Modal>
  );
}
