import { useEffect, useState } from 'react';
import { ExternalLink, KeyRound, Pencil, RefreshCw, Repeat, ShieldAlert, ShieldCheck, TriangleAlert } from 'lucide-react';
import type { CheckupIssue, CheckupLogin, CheckupSummary, LeakCheckProgress, LeakCheckResult, LoginSummary, WeakReason } from '../../passwords/types';
import { browser, onEvent } from '../bridge';
import { Card, EmptyState, ErrorNote, Spinner, toast } from '../components';
import { hostOf, pw, timeAgo } from './api';
import { LoginModal } from './LoginModal';

export interface CheckupData {
  summary: CheckupSummary;
  logins: CheckupLogin[];
}

export const loadCheckup = async (): Promise<CheckupData> => {
  const [summary, logins] = await Promise.all([pw.checkup(), pw.checkupDetails()]);
  return { summary, logins };
};

const WEAK_TEXT: Record<WeakReason, string> = {
  short: 'Shorter than 8 characters',
  common: 'One of the most common passwords',
  digits: 'Only digits',
  pattern: 'A simple pattern or repeated characters',
  site: "Contains the site's name",
  username: 'Contains your username',
};

const GROUPS: { issue: CheckupIssue; title: string; tone: 'red' | 'amber'; icon: typeof ShieldAlert; advice: string }[] = [
  {
    issue: 'breached',
    title: 'Leaked passwords',
    tone: 'red',
    icon: ShieldAlert,
    advice: 'These passwords appear in known data breaches, so attackers may try them. Change them first, on every site that uses them.',
  },
  {
    issue: 'reused',
    title: 'Reused passwords',
    tone: 'amber',
    icon: Repeat,
    advice: 'If one of these sites is breached, the same password unlocks the others. Give each site its own password.',
  },
  {
    issue: 'weak',
    title: 'Weak passwords',
    tone: 'amber',
    icon: TriangleAlert,
    advice: 'These are easy to guess. Use Generate in the editor for a strong random password.',
  },
];

/** "just now", "5 minutes ago", "on 3 Nov 2026". */
function when(ms: number): string {
  const t = timeAgo(ms);
  return /ago|now|yesterday|today/i.test(t) ? t.toLowerCase() : `on ${t}`;
}

function detail(login: CheckupLogin, issue: CheckupIssue): string {
  if (issue === 'breached') return `Seen ${(login.breachCount ?? 0).toLocaleString()} ${login.breachCount === 1 ? 'time' : 'times'} in data breaches`;
  if (issue === 'reused') return `Same password on ${login.reusedOn ?? 2} sites`;
  return login.weakReason ? WEAK_TEXT[login.weakReason] : 'Easy to guess';
}

export function Checkup({ data, logins, encryption, reload }: { data: CheckupData; logins: LoginSummary[]; encryption: boolean; reload: () => void }) {
  const { summary } = data;
  const [checking, setChecking] = useState(false);
  const [progress, setProgress] = useState<LeakCheckProgress | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [lastRun, setLastRun] = useState<LeakCheckResult | null>(null);
  const [editing, setEditing] = useState<LoginSummary | null>(null);

  useEffect(() => onEvent<LeakCheckProgress>('pw:checkupProgress', (p) => setProgress(p)), []);

  async function checkLeaks() {
    if (checking) return;
    setChecking(true);
    setProgress(null);
    setError(null);
    try {
      const result = await pw.checkLeaks();
      setLastRun(result);
      toast(result.breached ? `${result.breached} leaked ${result.breached === 1 ? 'password' : 'passwords'} found` : 'No leaked passwords found');
    } catch (err) {
      setError(err);
    } finally {
      setChecking(false);
      setProgress(null);
      reload();
    }
  }

  const edit = (id: string) => {
    const login = logins.find((l) => l.id === id);
    if (login) setEditing(login);
  };

  if (summary.total === 0) {
    if (!encryption) {
      return <EmptyState icon={TriangleAlert} title="Passwords are locked" text="Secure storage (the macOS Keychain) isn't available to Jape right now, so your saved passwords can't be read or checked." />;
    }
    return (
      <EmptyState
        icon={KeyRound}
        title="No saved passwords to check"
        text="Once Jape has saved passwords for you, Checkup finds the ones that are weak, reused on several sites, or exposed in known data breaches."
      />
    );
  }

  const problems = data.logins.length;
  const checked = summary.breached !== null;

  return (
    <div className="wk-stack pw-checkup">
      {!encryption && (
        <p className="wk-error" role="alert">
          Secure storage (the macOS Keychain) isn't available to Jape right now, so passwords can't be checked.
        </p>
      )}

      <div className="pw-ck-stats">
        <Stat label="Leaked" value={checked ? String(summary.breached) : '—'} tone={!checked ? 'muted' : summary.breached ? 'red' : 'green'} note={!checked ? 'Not checked yet' : summary.breached ? 'Found in data breaches' : 'None found in breaches'} />
        <Stat label="Reused" value={String(summary.reused)} tone={summary.reused ? 'amber' : 'green'} note={summary.reused ? 'Used on more than one site' : 'Every site has its own'} />
        <Stat label="Weak" value={String(summary.weak)} tone={summary.weak ? 'amber' : 'green'} note={summary.weak ? 'Easy to guess' : 'None look easy to guess'} />
        <Stat label="Saved passwords" value={String(summary.total)} tone="muted" note={problems ? `${problems} need${problems === 1 ? 's' : ''} attention` : 'No problems found'} />
      </div>

      <Card
        title="Check for leaks"
        actions={
          <button className="wk-btn primary" disabled={checking || !encryption} onClick={checkLeaks}>
            {checking ? <Spinner /> : checked ? <RefreshCw size={14} /> : <ShieldCheck size={14} />}
            {checking ? 'Checking…' : checked ? 'Check again' : 'Check for leaks'}
          </button>
        }
      >
        <div className="pw-ck-leak">
          <p className="pw-flat">
            Jape asks <strong>Have I Been Pwned</strong> whether your passwords appear in known data breaches. For each password, only the first 5 characters of its SHA-1 hash are sent — never the password or its full hash. The service answers with
            every leaked hash starting with those characters (plus random padding), and the match is made on this Mac. Nothing is sent until you press the button.
          </p>
          <p className="wk-muted wk-small pw-flat" aria-live="polite">
            {checking
              ? progress && progress.total > 0
                ? `Checking… ${progress.done} of ${progress.total} ${progress.total === 1 ? 'request' : 'requests'}`
                : 'Starting the check…'
              : summary.checkedAt
                ? `Last checked ${when(summary.checkedAt)}.${summary.unchecked ? ` ${summary.unchecked} ${summary.unchecked === 1 ? 'password was' : 'passwords were'} added or changed since then — check again to include ${summary.unchecked === 1 ? 'it' : 'them'}.` : ''}`
                : 'No leak check has run yet.'}
          </p>
          {checking && progress && progress.total > 0 && (
            <div className="pw-ck-progress" role="progressbar" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done}>
              <span style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }} />
            </div>
          )}
          {!checking && lastRun && lastRun.failed > 0 && (
            <p className="wk-note pw-flat">
              {lastRun.failed} {lastRun.failed === 1 ? 'password' : 'passwords'} couldn't be checked because some requests failed. Try again in a moment.
            </p>
          )}
          <ErrorNote error={error} />
        </div>
      </Card>

      {problems === 0 ? (
        <EmptyState
          icon={ShieldCheck}
          title="No problems found"
          text={
            checked && !summary.unchecked
              ? 'None of your saved passwords are weak or reused, and none were found in known data breaches.'
              : 'None of your saved passwords are weak or reused. Check for leaks to also look for them in known data breaches.'
          }
        />
      ) : (
        GROUPS.map((group) => {
          const items = data.logins.filter((l) => l.issues.includes(group.issue));
          if (!items.length) return null;
          return (
            <Card
              key={group.issue}
              className={`pw-ck-group ${group.tone}`}
              title={
                <span className="pw-ck-title">
                  <group.icon size={15} />
                  {group.title} <span className="wk-count">{items.length}</span>
                </span>
              }
            >
              <p className="wk-muted wk-small pw-flat pw-ck-advice">{group.advice}</p>
              <ul className="pw-ck-list">
                {items.map((l) => (
                  <li key={l.id}>
                    <div className="pw-ck-who">
                      <strong title={l.origin}>{hostOf(l.origin)}</strong>
                      <span className="wk-muted">{l.username || 'No username'}</span>
                    </div>
                    <span className={`wk-badge ${group.tone}`}>{detail(l, group.issue)}</span>
                    <div className="pw-ck-actions">
                      <button className="wk-btn small" onClick={() => browser().openUrl(l.origin)} title={`Open ${hostOf(l.origin)} to change your password there`}>
                        <ExternalLink size={13} /> Change password
                      </button>
                      <button className="wk-btn small" disabled={!encryption} onClick={() => edit(l.id)} title="Update the password saved in Jape">
                        <Pencil size={13} /> Edit
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          );
        })
      )}

      <p className="wk-muted wk-small pw-flat">
        Weak and reused passwords are found on this Mac. After you change a password on the site, save the new one here (Jape offers to when you sign in) so Checkup stays accurate.
      </p>

      {editing && (
        <LoginModal
          login={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            toast('Password updated');
            setEditing(null);
            reload();
          }}
        />
      )}
    </div>
  );
}

function Stat({ label, value, tone, note }: { label: string; value: string; tone: 'red' | 'amber' | 'green' | 'muted'; note: string }) {
  return (
    <div className={`wk-stat pw-ck-stat ${tone}`}>
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{note}</small>
    </div>
  );
}
