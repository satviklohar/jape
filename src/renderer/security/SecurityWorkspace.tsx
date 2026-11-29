import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  CircleAlert,
  Cookie,
  Download,
  EyeOff,
  Globe,
  KeyRound,
  LayoutDashboard,
  Lock,
  RadioTower,
  Search,
  Shield,
  ShieldCheck,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  X,
  type LucideIcon,
} from 'lucide-react';
import { browser, onEvent, type WorkspaceProps } from '../bridge';
import { Card, EmptyState, ErrorNote, Field, Modal, Spinner, WorkspaceShell, toast, useAsync, type NavItem } from '../components';
import { isOneShot, partitionLabel, type PermissionState, type StoredSite } from '../../security/permissions-kinds';
import { errorMessage, hostOf, openWorkspace, sec, type SbStatus } from './api';
import { KindIcon, kindText } from './kinds';
import { scoreProtections } from './score';
import './security.css';

type Section = 'overview' | 'permissions' | 'privacy' | 'security';
const isSection = (s: string | null): s is Section => s === 'overview' || s === 'permissions' || s === 'privacy' || s === 'security';
const DESCRIPTIONS: Record<Section, string> = {
  overview: 'What protects you while you browse, and what still needs attention.',
  permissions: 'Sites you allowed or blocked from using your camera, microphone, location and more.',
  privacy: 'How much sites can learn about you, and what Jape forgets.',
  security: 'Secure connections, dangerous downloads and phishing protection.',
};
const SB_DOCS = 'https://developers.google.com/safe-browsing/v4/get-started';

type Settings = Record<string, unknown>;

/** Jape's settings, kept in sync with the rest of the browser. */
function useSettings(nonce: number) {
  const [settings, setSettings] = useState<Settings>(() => browser().settings());
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => setSettings(browser().settings()), [nonce]);
  const set = useCallback(async (key: string, value: boolean, done?: string) => {
    setBusy(key);
    try {
      setSettings(await browser().setSetting({ [key]: value }));
      if (done) toast(done);
    } catch (err) {
      toast(`Couldn't change the setting: ${errorMessage(err)}`);
    } finally {
      setBusy(null);
    }
  }, []);
  return { settings, set, busy, on: (key: string) => settings[key] === true };
}
type SettingsApi = ReturnType<typeof useSettings>;

export function SecurityWorkspace({ section, nonce }: WorkspaceProps) {
  const [tab, setTab] = useState<Section>('overview');
  useEffect(() => {
    if (isSection(section)) setTab(section);
  }, [section, nonce]);
  const settings = useSettings(nonce);
  const summary = useAsync(() => sec.summary(), [nonce]);
  useEffect(() => onEvent('sec:permissionsChanged', () => summary.reload()), [summary.reload]);

  const nav: NavItem<Section>[] = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'permissions', label: 'Site permissions', icon: SlidersHorizontal, count: summary.data?.sites ?? null },
    { id: 'privacy', label: 'Privacy', icon: EyeOff },
    { id: 'security', label: 'Security', icon: Lock },
  ];
  return (
    <WorkspaceShell name="Security" icon={ShieldCheck} nav={nav} value={tab} onChange={setTab} description={DESCRIPTIONS[tab]} railFooter="Site permissions apply to every identity and private window. Private-window answers are forgotten when the window closes.">
      <div className="sec-center">
        {tab === 'overview' && <Overview settings={settings} nonce={nonce} summary={summary} go={setTab} />}
        {tab === 'permissions' && <SitePermissions nonce={nonce} />}
        {tab === 'privacy' && <Privacy settings={settings} nonce={nonce} />}
        {tab === 'security' && <SecuritySection settings={settings} nonce={nonce} />}
      </div>
    </WorkspaceShell>
  );
}

// ---------- shared pieces ----------

function Switch({ checked, onChange, disabled, label }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return <button type="button" role="switch" className="sec-switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)} />;
}

function Unavailable({ what, onRetry }: { what: string; onRetry?: () => void }) {
  return (
    <span className="sec-unavailable">
      <CircleAlert size={14} /> {what} isn't available right now.
      {onRetry && (
        <button className="sec-link" onClick={onRetry}>
          Try again
        </button>
      )}
    </span>
  );
}

function ToggleRow({ icon: Icon, title, text, setting, settings, onText, offText }: { icon: LucideIcon; title: string; text: ReactNode; setting: string; settings: SettingsApi; onText: string; offText: string }) {
  const on = settings.on(setting);
  return (
    <div className="sec-toggle">
      <Icon size={17} />
      <div>
        <strong>{title}</strong>
        <p>{text}</p>
      </div>
      {settings.busy === setting && <Spinner />}
      <Switch checked={on} label={title} disabled={settings.busy === setting} onChange={(v) => settings.set(setting, v, v ? onText : offText)} />
    </div>
  );
}

const TEXT = {
  adblock: 'Blocks ads and known trackers on every page, in every identity.',
  httpsOnly: "Upgrades pages to a secure connection, and warns you before loading one that doesn't have it.",
  thirdPartyCookies: "Cookies aren't sent to other sites embedded in a page, which stops cross-site tracking. Some embedded sign-ins (e.g. comment widgets) may need you to sign in again.",
  gpc: 'Tells sites not to sell or share your data (the Sec-GPC header). Sites decide whether to honour it.',
  clearOnExit: "Clear history, Site Time, cookies, site data and cache for all identities when Jape quits, and don't reopen the last tabs. Saved passwords and bookmarks are kept.",
  downloads: 'Asks before keeping apps, installers and scripts you download, so nothing runs by surprise.',
  safeBrowsing: 'Checks pages against Google Safe Browsing and stops you before known phishing and malware sites.',
};

// ---------- Overview ----------

interface Protection {
  id: string;
  icon: LucideIcon;
  title: string;
  text: string;
  on: boolean;
  status?: ReactNode;
  action: ReactNode;
}

function Overview({ settings, nonce, summary, go }: { settings: SettingsApi; nonce: number; summary: ReturnType<typeof useAsync<Awaited<ReturnType<typeof sec.summary>>>>; go: (s: Section) => void }) {
  const sb = useAsync<SbStatus>(() => sec.sbStatus(), [nonce, settings.settings.safeBrowsing]);
  const stats = useAsync(() => sec.stats(), [nonce]);
  const privacy = useAsync(() => sec.privacyStats(), [nonce]);
  const checkup = useAsync(() => sec.checkup(), [nonce]);

  const toggle = (key: string, title: string, onText: string, offText: string) => (
    <>
      {settings.busy === key && <Spinner />}
      <span className="wk-spacer" />
      <Switch checked={settings.on(key)} label={title} disabled={settings.busy === key} onChange={(v) => settings.set(key, v, v ? onText : offText)} />
    </>
  );

  const score = scoreProtections(settings.settings, sb);
  const on = score.states;
  const protections: Protection[] = [
    { id: 'adblock', icon: Shield, title: 'Ads & trackers', text: TEXT.adblock, on: on.adblock === 'on', action: toggle('adblock', 'Ads & trackers', 'Blocking ads & trackers on new page loads', 'Ad & tracker blocking turned off') },
    { id: 'https', icon: Lock, title: 'HTTPS-Only', text: TEXT.httpsOnly, on: on.https === 'on', action: toggle('httpsOnly', 'HTTPS-Only', 'HTTPS-Only mode on', 'HTTPS-Only mode off') },
    { id: '3pc', icon: Cookie, title: 'Third-party cookies blocked', text: TEXT.thirdPartyCookies, on: on['3pc'] === 'on', action: toggle('blockThirdPartyCookies', 'Third-party cookies', 'Third-party cookies blocked', 'Third-party cookies allowed') },
    { id: 'gpc', icon: RadioTower, title: 'Global Privacy Control', text: TEXT.gpc, on: on.gpc === 'on', action: toggle('globalPrivacyControl', 'Global Privacy Control', 'Sending Global Privacy Control', 'Global Privacy Control off') },
    {
      id: 'sb',
      icon: ShieldAlert,
      title: 'Phishing & malware protection',
      text: TEXT.safeBrowsing,
      on: on.sb === 'on',
      status: on.sb === 'unavailable' ? <span className="wk-badge">Unavailable</span> : on.sb === 'setup' ? <span className="wk-badge amber">Needs setup</span> : null,
      action: sb.loading && !sb.data ? (
        <Spinner />
      ) : sb.error ? (
        <Unavailable what="Safe Browsing" onRetry={sb.reload} />
      ) : sb.data && !sb.data.configured ? (
        <button className="wk-btn small" onClick={() => go('security')}>
          Set up
        </button>
      ) : (
        toggle('safeBrowsing', 'Phishing & malware protection', 'Safe Browsing on', 'Safe Browsing off')
      ),
    },
    { id: 'dl', icon: Download, title: 'Download warnings', text: TEXT.downloads, on: on.dl === 'on', action: toggle('downloadWarnings', 'Download warnings', 'Download warnings on', 'Download warnings off') },
  ];
  const onCount = score.on;
  const all = onCount === score.total;

  const s = summary.data;
  const c = checkup.data;
  const issues = c ? c.weak + c.reused + (c.breached ?? 0) : 0;

  return (
    <>
      <div className="sec-score">
        <span className={`sec-score-icon ${all ? '' : 'partial'}`}>{all ? <ShieldCheck size={20} /> : <ShieldAlert size={20} />}</span>
        <div>
          <strong>
            {onCount} of {score.total} protections on
          </strong>
          <p>{all ? 'Every protection is working. Jape also asks before any site uses your camera, microphone or location.' : 'Turn on the rest below. Site permission prompts are always on.'}</p>
        </div>
        <div className="sec-meter" aria-hidden="true">
          {protections.map((p) => (
            <i key={p.id} className={p.on ? 'on' : ''} />
          ))}
        </div>
      </div>

      <div className="sec-cards">
        {protections.map((p) => (
          <article key={p.id} className={`sec-card ${p.on ? 'on' : ''}`}>
            <div className="sec-card-head">
              <span className="sec-card-icon">
                <p.icon size={16} />
              </span>
              <strong>{p.title}</strong>
              {p.status ?? <span className={`wk-badge ${p.on ? 'green' : ''}`}>{p.on ? 'On' : 'Off'}</span>}
            </div>
            <p>{p.text}</p>
            <footer>{p.action}</footer>
          </article>
        ))}

        <article className={`sec-card ${s ? 'on' : ''}`}>
          <div className="sec-card-head">
            <span className="sec-card-icon">
              <SlidersHorizontal size={16} />
            </span>
            <strong>Site permissions</strong>
            <span className="wk-badge green">Always on</span>
          </div>
          <p>
            {summary.error
              ? "Couldn't load your site permissions."
              : s
                ? s.sitesWithSensitiveAccess
                  ? `${s.sitesWithSensitiveAccess} site${s.sitesWithSensitiveAccess === 1 ? ' has' : 's have'} access to your camera, microphone, location, notifications or similar.`
                  : 'No site has access to your camera, microphone, location or notifications.'
                : 'Loading…'}{' '}
            Sites must ask first; anything unknown is refused.
          </p>
          <footer>
            {summary.error ? (
              <Unavailable what="Site permissions" onRetry={summary.reload} />
            ) : (
              <button className="wk-btn small" onClick={() => go('permissions')}>
                Review sites
              </button>
            )}
          </footer>
        </article>

        <article className={`sec-card ${c && !issues ? 'on' : ''}`}>
          <div className="sec-card-head">
            <span className="sec-card-icon">
              <KeyRound size={16} />
            </span>
            <strong>Password health</strong>
            {c && c.total > 0 && <span className={`wk-badge ${issues ? 'amber' : 'green'}`}>{issues ? `${issues} issue${issues === 1 ? '' : 's'}` : 'Healthy'}</span>}
          </div>
          <p>
            {checkup.error
              ? 'Password Checkup isn\'t available right now.'
              : !c
                ? 'Loading…'
                : c.total === 0
                  ? 'No saved passwords yet.'
                  : `${c.total} saved · ${c.weak} weak · ${c.reused} reused · ${c.breached == null ? 'leaks not checked yet' : `${c.breached} found in leaks`}.`}
          </p>
          <footer>
            <button className="wk-btn small" onClick={() => openWorkspace('passwords', 'checkup') || toast("Passwords didn't load. Try restarting Jape.")}>
              Open Checkup
            </button>
          </footer>
        </article>
      </div>

      <Stats stats={stats.data} privacy={privacy.data} />
    </>
  );
}

function Stats({ stats, privacy }: { stats: { httpsUpgrades: number; unsafeBlocked: number; downloadsWarned: number } | null; privacy: { thirdPartyCookiesBlocked: number } | null }) {
  const items: [string, number][] = [];
  if (stats) items.push(['Connections upgraded to HTTPS', stats.httpsUpgrades], ['Unsafe pages stopped', stats.unsafeBlocked], ['Downloads warned about', stats.downloadsWarned]);
  if (privacy) items.push(['Third-party cookies blocked today', privacy.thirdPartyCookiesBlocked]);
  if (!items.length) return null;
  return (
    <div className="sec-stats">
      {items.map(([label, value]) => (
        <div key={label} className="wk-stat">
          <span>{label}</span>
          <strong>{Number(value ?? 0).toLocaleString()}</strong>
        </div>
      ))}
    </div>
  );
}

// ---------- Site permissions ----------

function SitePermissions({ nonce }: { nonce: number }) {
  const list = useAsync(() => sec.allSites(), [nonce]);
  const [query, setQuery] = useState('');
  const [confirmAll, setConfirmAll] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => onEvent('sec:permissionsChanged', () => list.reload()), [list.reload]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (list.data ?? []).filter((s) => !q || s.origin.toLowerCase().includes(q));
  }, [list.data, query]);

  async function run(key: string, fn: () => Promise<unknown>, done?: string) {
    setBusy(key);
    setError(null);
    try {
      await fn();
      await list.reload();
      if (done) toast(done);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  if (list.loading && !list.data)
    return (
      <div className="sec-loading">
        <Spinner label="Loading site permissions…" />
      </div>
    );
  if (list.error && !list.data)
    return (
      <EmptyState
        icon={CircleAlert}
        title="Couldn't load site permissions"
        text={errorMessage(list.error)}
        action={
          <button className="wk-btn primary" onClick={list.reload}>
            Try again
          </button>
        }
      />
    );
  if (!list.data?.length)
    return <EmptyState icon={SlidersHorizontal} title="No site permissions yet" text="When a site asks to use your camera, microphone, location or notifications, your answer shows up here — for every identity." />;

  const key = (s: StoredSite) => `${s.partition}\n${s.origin}`;
  return (
    <Card
      title={`${list.data.length} site${list.data.length === 1 ? '' : 's'}`}
      actions={
        <div className="wk-row">
          <label className="sec-search">
            <Search size={13} />
            <input className="wk-input" placeholder="Filter sites" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Filter sites" />
          </label>
          <button className="wk-btn small danger" onClick={() => setConfirmAll(true)} disabled={!!busy}>
            Reset all
          </button>
        </div>
      }
    >
      {error && <ErrorNote error={error} />}
      {!rows.length ? (
        <p className="wk-muted">No site matches “{query}”.</p>
      ) : (
        <div className="sec-table-wrap">
          <table className="wk-table sec-table">
            <thead>
              <tr>
                <th>Site</th>
                <th>Permissions</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {rows.map((site) => (
                <tr key={key(site)}>
                  <td>
                    <div className="sec-site">
                      <strong title={site.origin}>{hostOf(site.origin)}</strong>
                      <small>
                        {partitionLabel(site.partition).label}
                        {site.origin.startsWith('http:') ? ' · not secure' : ''}
                      </small>
                    </div>
                  </td>
                  <td>
                    <div className="sec-decisions">
                      {Object.entries(site.decisions).map(([kind, decision]) => (
                        <span key={kind} className={`sec-decision ${decision}`} title={kindText(kind).wants}>
                          <KindIcon kind={kind} size={13} />
                          {kindText(kind).name}
                          <select
                            className="wk-select"
                            value={decision}
                            disabled={!!busy}
                            aria-label={`${kindText(kind).name} for ${hostOf(site.origin)}`}
                            onChange={(e) => run(key(site), () => sec.setSitePermission(site.partition, site.origin, kind, e.target.value as PermissionState))}
                          >
                            {!isOneShot(kind) && <option value="allow">Allowed</option>}
                            <option value="block">Blocked</option>
                            <option value="ask">Ask</option>
                          </select>
                        </span>
                      ))}
                    </div>
                  </td>
                  <td>
                    {busy === key(site) ? (
                      <Spinner />
                    ) : (
                      <button className="wk-btn small ghost" disabled={!!busy} onClick={() => run(key(site), () => sec.resetSite(site.partition, site.origin), `${hostOf(site.origin)} will ask again`)}>
                        Reset
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {confirmAll && (
        <Modal
          title="Reset all site permissions?"
          onClose={() => setConfirmAll(false)}
          footer={
            <>
              <button className="wk-btn" onClick={() => setConfirmAll(false)} disabled={busy === '*'}>
                Cancel
              </button>
              <button
                className="wk-btn primary"
                disabled={busy === '*'}
                onClick={() => run('*', () => sec.resetAll(), 'Every site will ask again').then(() => setConfirmAll(false))}
              >
                {busy === '*' ? <Spinner /> : 'Reset all'}
              </button>
            </>
          }
        >
          <p style={{ margin: 0, lineHeight: 1.5 }}>Every site in every identity forgets what you allowed or blocked, and will ask again next time. Pages already using your camera or microphone keep it until you reload them.</p>
        </Modal>
      )}
    </Card>
  );
}

// ---------- Privacy ----------

function Privacy({ settings, nonce }: { settings: SettingsApi; nonce: number }) {
  const privacy = useAsync(() => sec.privacyStats(), [nonce]);
  return (
    <>
      <Card title="Tracking">
        <div className="sec-toggles">
          <ToggleRow icon={Shield} title="Block ads & trackers" text={TEXT.adblock} setting="adblock" settings={settings} onText="Blocking ads & trackers on new page loads" offText="Ad & tracker blocking turned off" />
          <ToggleRow icon={Cookie} title="Block third-party cookies" text={TEXT.thirdPartyCookies} setting="blockThirdPartyCookies" settings={settings} onText="Third-party cookies blocked" offText="Third-party cookies allowed" />
          <ToggleRow icon={RadioTower} title="Send Global Privacy Control" text={TEXT.gpc} setting="globalPrivacyControl" settings={settings} onText="Sending Global Privacy Control" offText="Global Privacy Control off" />
        </div>
        {privacy.data ? (
          <p className="wk-small wk-muted">{privacy.data.thirdPartyCookiesBlocked.toLocaleString()} third-party cookies blocked today.</p>
        ) : privacy.error ? (
          <Unavailable what="Today's cookie count" onRetry={privacy.reload} />
        ) : null}
      </Card>
      <Card title="When Jape quits">
        <div className="sec-toggles">
          <ToggleRow icon={Trash2} title="Clear browsing data on exit" text={TEXT.clearOnExit} setting="clearOnExit" settings={settings} onText="Browsing data will be cleared when Jape quits" offText="Browsing data is kept when Jape quits" />
        </div>
      </Card>
    </>
  );
}

// ---------- Security ----------

function SecuritySection({ settings, nonce }: { settings: SettingsApi; nonce: number }) {
  return (
    <>
      <Card title="Secure connections">
        <div className="sec-toggles">
          <ToggleRow icon={Lock} title="HTTPS-Only mode" text={TEXT.httpsOnly} setting="httpsOnly" settings={settings} onText="HTTPS-Only mode on" offText="HTTPS-Only mode off" />
        </div>
        <HttpsExceptions nonce={nonce} />
      </Card>
      <Card title="Downloads">
        <div className="sec-toggles">
          <ToggleRow icon={Download} title="Warn about risky downloads" text={TEXT.downloads} setting="downloadWarnings" settings={settings} onText="Download warnings on" offText="Download warnings off" />
        </div>
      </Card>
      <SafeBrowsing settings={settings} nonce={nonce} />
    </>
  );
}

function HttpsExceptions({ nonce }: { nonce: number }) {
  const list = useAsync(() => sec.httpsExceptions(), [nonce]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function remove(host: string) {
    setBusy(host);
    setError(null);
    try {
      list.setData(await sec.removeHttpsException(host));
      toast(`${host} will use HTTPS again`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }
  return (
    <div className="wk-stack" style={{ marginTop: 12 }}>
      <strong className="wk-small">Sites allowed without HTTPS</strong>
      {list.loading && !list.data ? (
        <Spinner label="Loading…" />
      ) : list.error && !list.data ? (
        <Unavailable what="The exceptions list" onRetry={list.reload} />
      ) : !list.data?.length ? (
        <p className="wk-small wk-muted" style={{ margin: 0 }}>
          None. When you choose to continue to a site that only works without HTTPS, it's listed here.
        </p>
      ) : (
        <ul className="sec-list">
          {list.data.map((host) => (
            <li key={host}>
              <Globe size={14} className="wk-muted" />
              <span>{host}</span>
              <button className="wk-btn small ghost" aria-label={`Remove ${host}`} title="Remove exception" disabled={!!busy} onClick={() => remove(host)}>
                {busy === host ? <Spinner /> : <X size={13} />}
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && <ErrorNote error={error} />}
    </div>
  );
}

function SafeBrowsing({ settings, nonce }: { settings: SettingsApi; nonce: number }) {
  const status = useAsync<SbStatus>(() => sec.sbStatus(), [nonce]);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState<'save' | 'clear' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const s = status.data;

  async function save() {
    const value = key.trim();
    if (!value) return;
    setBusy('save');
    setError(null);
    try {
      const res = await sec.sbSaveKey(value);
      if ('error' in res) setError(res.error);
      else {
        setKey('');
        toast('API key saved');
        if (!settings.on('safeBrowsing')) await settings.set('safeBrowsing', true);
        await status.reload();
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }
  async function clear() {
    setBusy('clear');
    setError(null);
    try {
      await sec.sbClearKey();
      toast('API key removed');
      await status.reload();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }
  async function toggle(v: boolean) {
    await settings.set('safeBrowsing', v, v ? 'Safe Browsing on' : 'Safe Browsing off');
    await status.reload();
  }

  const badge = !s ? null : !s.configured ? <span className="wk-badge amber">Needs setup</span> : s.enabled && settings.on('safeBrowsing') ? <span className="wk-badge green">On</span> : <span className="wk-badge">Off</span>;
  return (
    <Card title="Phishing & malware protection" actions={badge}>
      {status.loading && !s ? (
        <Spinner label="Checking Safe Browsing…" />
      ) : status.error && !s ? (
        <Unavailable what="Safe Browsing setup" onRetry={status.reload} />
      ) : s ? (
        <div className="wk-stack">
          <div className="sec-toggles">
            <div className="sec-toggle">
              <ShieldAlert size={17} />
              <div>
                <strong>Google Safe Browsing</strong>
                <p>{TEXT.safeBrowsing}</p>
              </div>
              {settings.busy === 'safeBrowsing' && <Spinner />}
              <Switch checked={settings.on('safeBrowsing') && s.configured} label="Google Safe Browsing" disabled={!s.configured || settings.busy === 'safeBrowsing'} onChange={toggle} />
            </div>
          </div>
          {s.error && <p className="wk-error">{s.error}</p>}
          {s.source === 'env' ? (
            <p className="wk-note">Using an API key from Jape's environment. To change it, change the environment Jape starts with.</p>
          ) : (
            <Field
              label={s.source === 'saved' ? 'Replace API key' : 'Google Safe Browsing API key'}
              hint={
                <>
                  Free for non-commercial use.{' '}
                  <button type="button" className="sec-link" onClick={() => browser().openUrl(SB_DOCS)}>
                    How to get a key
                  </button>
                </>
              }
            >
              <div className="sec-key-row">
                <input className="wk-input code" type="password" autoComplete="off" spellCheck={false} placeholder={s.source === 'saved' ? 'A key is saved — paste a new one to replace it' : 'AIza…'} value={key} onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} />
                <button className="wk-btn primary" onClick={save} disabled={!key.trim() || !!busy}>
                  {busy === 'save' ? <Spinner /> : 'Save'}
                </button>
                {s.source === 'saved' && (
                  <button className="wk-btn danger" onClick={clear} disabled={!!busy}>
                    {busy === 'clear' ? <Spinner /> : 'Remove key'}
                  </button>
                )}
              </div>
            </Field>
          )}
          {error && <ErrorNote error={error} />}
          <p className="wk-note">
            Privacy: while this is on, the addresses of pages you open are sent to Google to be checked. Google's Safe Browsing terms apply. Turn it off to stop sending them.
          </p>
        </div>
      ) : null}
    </Card>
  );
}
