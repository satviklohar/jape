import { useEffect, useState } from 'react';
import { Bookmark, CircleCheck, FolderInput, History, KeyRound, RefreshCw, TriangleAlert } from 'lucide-react';
import type { ImportCounts, ImportResult, ImportStep } from '../../passwords/types';
import { browser, onEvent } from '../bridge';
import { Card, EmptyState, ErrorNote, Spinner, toast, useAsync } from '../components';
import { pw } from './api';

const STEP_LABEL: Record<ImportStep, string> = {
  bookmarks: 'Importing bookmarks…',
  history: 'Importing history…',
  keychain: 'Waiting for you to allow Keychain access in the macOS dialog…',
  passwords: 'Importing passwords…',
};

type What = { bookmarks: boolean; history: boolean; passwords: boolean };

export function ChromeImport({ encryption, onImported }: { encryption: boolean; onImported: () => void }) {
  const profiles = useAsync(() => pw.chromeProfiles());
  const [profile, setProfile] = useState<string | null>(null);
  const [what, setWhat] = useState<What>({ bookmarks: true, history: true, passwords: true });
  const [running, setRunning] = useState<ImportStep | 'start' | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState<unknown>(null);

  const list = profiles.data?.profiles ?? [];
  const current = list.find((p) => p.dir === profile) ?? list[0] ?? null;
  // What this profile actually has (and passwords only when Jape can store them).
  const available: What = {
    bookmarks: !!current?.has.bookmarks,
    history: !!current?.has.history,
    passwords: !!current?.has.passwords && encryption,
  };
  const chosen: What = { bookmarks: what.bookmarks && available.bookmarks, history: what.history && available.history, passwords: what.passwords && available.passwords };
  const anything = chosen.bookmarks || chosen.history || chosen.passwords;

  useEffect(() => onEvent<{ step: ImportStep }>('pw:importProgress', (p) => setRunning((r) => (r ? p.step : r))), []);

  async function start() {
    if (!current || !anything || running) return;
    setRunning('start');
    setResult(null);
    setError(null);
    try {
      const r = await pw.importChrome({ profile: current.dir, ...chosen });
      setResult(r);
      if ((r.bookmarks && r.bookmarks.imported > 0) || (r.history && r.history.imported > 0)) await browser().reloadData();
      if (r.passwords) onImported();
      toast('Import from Chrome finished');
    } catch (err) {
      setError(err);
    } finally {
      setRunning(null);
    }
  }

  if (profiles.loading && !profiles.data) {
    return (
      <div className="pw-loading">
        <Spinner label="Looking for Chrome profiles…" />
      </div>
    );
  }
  if (profiles.error) {
    return <EmptyState icon={TriangleAlert} title="Couldn't look for Chrome" text={String((profiles.error as Error).message ?? profiles.error)} action={<button className="wk-btn" onClick={profiles.reload}>Try again</button>} />;
  }
  if (!profiles.data?.dataDir || list.length === 0) {
    return (
      <EmptyState
        icon={FolderInput}
        title="No Chrome profiles found"
        text={profiles.data?.dataDir ? `Chrome's folder (${profiles.data.dataDir}) has no profiles with bookmarks, history or passwords.` : "Google Chrome doesn't seem to be installed for this user (~/Library/Application Support/Google/Chrome wasn't found)."}
        action={
          <button className="wk-btn" onClick={profiles.reload}>
            <RefreshCw size={14} /> Check again
          </button>
        }
      />
    );
  }

  const option = (key: keyof What, label: string, Icon: typeof Bookmark, note: string) => (
    <label className={`pw-option ${available[key] ? '' : 'off'}`}>
      <input type="checkbox" checked={chosen[key]} disabled={!available[key] || !!running} onChange={(e) => setWhat({ ...what, [key]: e.target.checked })} />
      <Icon size={16} />
      <span>
        <strong>{label}</strong>
        <small className="wk-muted">{note}</small>
      </span>
    </label>
  );

  return (
    <div className="wk-stack pw-import">
      <Card title="1. Choose a Chrome profile" actions={<button className="wk-btn ghost small" onClick={profiles.reload} disabled={!!running}><RefreshCw size={13} /> Refresh</button>}>
        <div className="pw-profiles" role="radiogroup" aria-label="Chrome profile">
          {list.map((p) => (
            <label key={p.dir} className={`pw-profile ${current?.dir === p.dir ? 'on' : ''}`}>
              <input type="radio" name="chrome-profile" checked={current?.dir === p.dir} disabled={!!running} onChange={() => setProfile(p.dir)} />
              <span className="pw-avatar">{p.name.slice(0, 1).toUpperCase()}</span>
              <span>
                <strong>{p.name}</strong>
                <small className="wk-muted">{p.email ?? p.dir}</small>
              </span>
            </label>
          ))}
        </div>
      </Card>

      <Card title="2. Choose what to import">
        <div className="wk-stack">
          {option('bookmarks', 'Bookmarks', Bookmark, available.bookmarks ? 'All folders, added to your Jape bookmarks. Bookmarks you already have are skipped.' : 'This profile has no bookmarks.')}
          {option('history', 'History', History, available.history ? 'Up to the 20,000 most recent visits, with their original dates.' : 'This profile has no history.')}
          {option(
            'passwords',
            'Passwords',
            KeyRound,
            !current?.has.passwords ? 'This profile has no saved passwords.' : !encryption ? "Unavailable: Jape can't store passwords without the macOS Keychain." : 'Saved logins and “never save” sites, encrypted in Jape’s vault.',
          )}
          {chosen.passwords && (
            <p className="wk-note pw-flat">
              <strong>macOS will ask for permission.</strong> Chrome locks its passwords with a key in your Keychain called “Chrome Safe Storage”. When you start, macOS shows a dialog asking whether to allow access — click <strong>Allow</strong> (you may need your Mac password). If you click Deny, everything else is still imported and the passwords are reported as skipped.
            </p>
          )}
          <p className="wk-muted wk-small pw-flat">Chrome doesn't need to be closed. Jape reads copies of its files and deletes the copies when done; nothing in Chrome is changed.</p>
        </div>
      </Card>

      <div className="wk-row">
        <button className="wk-btn primary" disabled={!anything || !!running} onClick={start}>
          {running ? <Spinner /> : <FolderInput size={14} />} {running ? 'Importing…' : `Import from “${current?.name ?? 'Chrome'}”`}
        </button>
        {running && <span className="wk-muted">{running === 'start' ? 'Starting…' : STEP_LABEL[running]}</span>}
      </div>
      <ErrorNote error={error} />
      {result && <ImportSummary result={result} />}
    </div>
  );
}

function Row({ label, counts, extra }: { label: string; counts: ImportCounts; extra?: string }) {
  return (
    <li className={counts.error ? 'bad' : ''}>
      {counts.error ? <TriangleAlert size={15} /> : <CircleCheck size={15} />}
      <strong>{label}</strong>
      <span>
        {counts.imported.toLocaleString()} imported · {counts.skipped.toLocaleString()} skipped{extra}
        {counts.error && <span className="pw-row-error">{counts.error}</span>}
      </span>
    </li>
  );
}

function ImportSummary({ result }: { result: ImportResult }) {
  const p = result.passwords;
  const passwordExtra = p ? [p.updated ? ` · ${p.updated} updated` : '', p.failed ? ` · ${p.failed} couldn't be decrypted` : '', p.neverSites ? ` · ${p.neverSites} “never save” sites` : ''].join('') : '';
  return (
    <Card title="Import finished">
      <ul className="pw-summary">
        {result.bookmarks && <Row label="Bookmarks" counts={result.bookmarks} />}
        {result.history && <Row label="History" counts={result.history} extra=" (visits already in Jape, or not web pages)" />}
        {p && <Row label="Passwords" counts={p} extra={passwordExtra} />}
      </ul>
    </Card>
  );
}
