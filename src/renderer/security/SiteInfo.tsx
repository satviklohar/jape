import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronRight, Cookie, Laptop, Lock, LockOpen, RotateCw, Shield, ShieldCheck, X } from 'lucide-react';
import { browser, onEvent, type TabInfo } from '../bridge';
import { ErrorNote, Spinner, toast, useAsync } from '../components';
import { useToolEvents } from '../tools/tools';
import { PRIMARY_KINDS, isOneShot, partitionLabel, type PermissionState, type SiteCertificate, type SitePermissionsView } from '../../security/permissions-kinds';
import { useAnchor } from './anchor';
import { errorMessage, isLocalHost, openWorkspace, originOfUrl, sec } from './api';
import { KindIcon, kindText } from './kinds';
import './security.css';

const WIDTH = 372;

interface Site {
  tabId: number;
  url: string;
  origin: string;
  host: string;
  hostname: string;
  https: boolean;
  local: boolean;
  partition: string | null;
  isPrivate: boolean;
  blocked: number;
}

function siteOf(tab: TabInfo | null): Site | null {
  const origin = originOfUrl(tab?.url);
  if (!tab || !origin) return null;
  const u = new URL(origin);
  return {
    tabId: tab.id,
    url: tab.url,
    origin,
    host: u.host,
    hostname: u.hostname,
    https: u.protocol === 'https:',
    local: isLocalHost(u.hostname),
    partition: tab.partition ?? null,
    isPrivate: !!tab.private,
    blocked: tab.blocked ?? 0,
  };
}

/** The identity the tab uses: the name the address bar shows for it, if any. */
function identityName(site: Site): string {
  if (site.isPrivate) return 'Private window';
  const chip = document.getElementById('identity-chip');
  const name = chip && !chip.hidden ? chip.textContent?.trim() : '';
  if (name) return `${name} identity`;
  return site.partition && partitionLabel(site.partition).type === 'identity' ? 'Identity' : 'Personal identity';
}

/** Site information: opened from the padlock at the left of the address bar. */
export function SiteInfo() {
  const [site, setSite] = useState<Site | null>(null);
  const close = useCallback(() => setSite(null), []);
  useToolEvents(
    'siteinfo',
    useCallback(() => setSite((cur) => (cur ? null : siteOf(browser().activeTab()))), []),
  );

  // Esc closes; so does switching tabs or the page going to another site.
  useEffect(() => {
    if (!site) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    const onTab = () => {
      const now = siteOf(browser().activeTab());
      if (!now || now.tabId !== site.tabId || now.origin !== site.origin) close();
      else if (now.blocked !== site.blocked) setSite(now);
    };
    document.addEventListener('keydown', onKey);
    window.addEventListener('jape-active-tab', onTab);
    return () => {
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('jape-active-tab', onTab);
    };
  }, [site, close]);

  const anchor = useAnchor(!!site, WIDTH);
  if (!site) return null;
  return (
    <div className="sec-pop-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="sec-pop" role="dialog" aria-label={`Site information for ${site.host}`} style={{ left: anchor.left, top: anchor.top }}>
        <header className="sec-pop-head">
          <div>
            <strong>{site.host}</strong>
            <small>{identityName(site)}</small>
          </div>
          <button className="wk-btn ghost icon" aria-label="Close" onClick={close}>
            <X size={15} />
          </button>
        </header>
        <div className="sec-pop-body">
          <Connection site={site} />
          {site.partition ? (
            <>
              <Permissions site={site} partition={site.partition} />
              <SiteData site={site} partition={site.partition} />
            </>
          ) : (
            <section className="sec-pop-section">
              <p className="wk-muted">Permissions and site data aren't available for this tab yet. Wait for the page to load, then try again.</p>
            </section>
          )}
          <Trackers site={site} />
        </div>
        <footer className="sec-pop-foot">
          <button
            className="wk-btn small ghost"
            onClick={() => {
              if (openWorkspace('security', 'permissions')) close();
              else toast("The Security Center didn't load. Try restarting Jape.");
            }}
          >
            <ShieldCheck size={14} /> Security Center
          </button>
        </footer>
      </div>
    </div>
  );
}

// ---------- connection + certificate ----------

const day = (seconds: number) => (seconds > 0 ? new Date(seconds * 1000).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '—');
/** "CN=R11, O=Let's Encrypt" style names as Chromium gives them, or a plain name. */
const shortName = (name: string) => name.trim() || 'Unknown';

function Connection({ site }: { site: Site }) {
  const [showCert, setShowCert] = useState(false);
  const httpsOnly = browser().settings().httpsOnly === true;
  const [turningOn, setTurningOn] = useState(false);

  if (!site.https) {
    if (site.local)
      return (
        <section className="sec-pop-section">
          <div className="sec-conn local">
            <Laptop size={17} />
            <div>
              <strong>Local page</strong>
              <p className="wk-muted">This page comes from a server on your own computer (localhost). The connection isn't encrypted, but it doesn't leave this machine.</p>
            </div>
          </div>
        </section>
      );
    return (
      <section className="sec-pop-section">
        <div className="sec-conn insecure">
          <LockOpen size={17} />
          <div>
            <strong>Not secure</strong>
            <p>Anything you type here could be seen by others — don't enter passwords or card details.</p>
            {httpsOnly ? (
              <p className="wk-muted wk-small">HTTPS-Only is on, but this site loaded without a secure connection (it may not offer one, or you made an exception for it).</p>
            ) : (
              <p className="wk-small">
                <button
                  className="sec-link"
                  disabled={turningOn}
                  onClick={async () => {
                    setTurningOn(true);
                    try {
                      await browser().setSetting({ httpsOnly: true });
                      toast('HTTPS-Only is on: Jape will try secure connections first');
                    } catch {
                      toast("Couldn't change the setting");
                    } finally {
                      setTurningOn(false);
                    }
                  }}
                >
                  Turn on HTTPS-Only mode
                </button>{' '}
                <span className="wk-muted">to use secure connections whenever sites offer them.</span>
              </p>
            )}
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="sec-pop-section">
      <div className="sec-conn secure">
        <Lock size={17} />
        <div>
          <strong>Connection is secure</strong>
          <p className="wk-muted">What you send to and receive from this site is encrypted, and Chromium checked its certificate.</p>
        </div>
      </div>
      <button className="sec-disclose" aria-expanded={showCert} onClick={() => setShowCert((v) => !v)}>
        <ChevronRight size={13} /> Certificate details
      </button>
      {showCert && <Certificate site={site} />}
    </section>
  );
}

function Certificate({ site }: { site: Site }) {
  const { data, error, loading } = useAsync<SiteCertificate | null>(() => sec.certificate(site.hostname, site.partition ?? 'persist:jape'), [site.hostname, site.partition]);
  if (loading) return <Spinner label="Loading certificate…" />;
  if (error) return <p className="wk-error">{errorMessage(error)}</p>;
  if (!data)
    return (
      <p className="wk-muted wk-small">
        Jape hasn't seen this site's certificate since it started (Chromium reuses connections it already checked). Reload the page to see the details.
      </p>
    );
  const soon = data.validExpiry > 0 && data.validExpiry * 1000 - Date.now() < 14 * 86_400_000;
  return (
    <dl className="sec-cert">
      <dt>Issued to</dt>
      <dd>{shortName(data.subjectName)}</dd>
      <dt>Issued by</dt>
      <dd>{shortName(data.issuerName)}</dd>
      <dt>Valid</dt>
      <dd className={soon ? 'sec-warn' : undefined}>
        {day(data.validStart)} – {day(data.validExpiry)}
        {soon && ' (expires soon)'}
      </dd>
      <dt>Chromium's check</dt>
      <dd className={data.verified ? 'sec-ok' : 'sec-warn'}>{data.verified ? 'Valid and trusted' : `Problem: ${data.verificationResult || 'not trusted'}`}</dd>
      {data.fingerprint && (
        <>
          <dt>Fingerprint</dt>
          <dd className="mono">{data.fingerprint}</dd>
        </>
      )}
    </dl>
  );
}

// ---------- permissions ----------

function Permissions({ site, partition }: { site: Site; partition: string }) {
  const [view, setView] = useState<SitePermissionsView | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [showAll, setShowAll] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [changed, setChanged] = useState(false);

  const load = useCallback(async () => {
    try {
      setView(await sec.sitePermissions(partition, site.origin));
      setError(null);
    } catch (err) {
      setError(err);
    }
  }, [partition, site.origin]);
  useEffect(() => {
    load();
    return onEvent('sec:permissionsChanged', () => load());
  }, [load]);

  const rows = useMemo(() => {
    if (!view) return [];
    return showAll ? view.rows : view.rows.filter((r) => (PRIMARY_KINDS as readonly string[]).includes(r.kind) || r.state !== 'ask');
  }, [view, showAll]);

  async function change(kind: string, state: PermissionState) {
    setSaving(kind);
    try {
      setView(await sec.setSitePermission(partition, site.origin, kind, state));
      setChanged(true);
      setError(null);
    } catch (err) {
      setError(err);
    } finally {
      setSaving(null);
    }
  }
  async function reset() {
    setSaving('*');
    try {
      setView(await sec.resetSite(partition, site.origin));
      setChanged(true);
      toast(`Permissions for ${site.host} reset — it will ask again`);
    } catch (err) {
      setError(err);
    } finally {
      setSaving(null);
    }
  }

  const hidden = view ? view.rows.length - rows.length : 0;
  const anySet = view?.rows.some((r) => r.state !== 'ask');
  return (
    <section className="sec-pop-section">
      <h3>Permissions</h3>
      {!view && !error && <Spinner label="Loading…" />}
      {error ? <ErrorNote error={errorMessage(error)} /> : null}
      {view && (
        <>
          {!view.secure && <p className="wk-small wk-muted">Without a secure connection this site can't use your camera, microphone, location, notifications or other sensitive features.</p>}
          <ul className="sec-perm-list">
            {rows.map((row) => {
              const oneShot = isOneShot(row.kind);
              return (
                <li key={row.kind} className={`${row.state} ${row.available ? '' : 'off'}`}>
                  <KindIcon kind={row.kind} />
                  <span title={kindText(row.kind).wants}>{kindText(row.kind).name}</span>
                  {saving === row.kind && <Spinner />}
                  <select
                    className="wk-select sec-select"
                    aria-label={`${kindText(row.kind).name} for ${site.host}`}
                    value={row.state}
                    disabled={!row.available || !!saving}
                    title={row.available ? undefined : 'Needs a secure (https) connection'}
                    onChange={(e) => change(row.kind, e.target.value as PermissionState)}
                  >
                    <option value="ask">{oneShot ? 'Ask every time' : 'Ask'}</option>
                    {!oneShot && <option value="allow">Allow</option>}
                    <option value="block">Block</option>
                  </select>
                </li>
              );
            })}
          </ul>
          <div className="sec-row">
            {hidden > 0 || showAll ? (
              <button className="sec-link wk-small" onClick={() => setShowAll((v) => !v)}>
                {showAll ? 'Show fewer' : `Show all permissions (${view.rows.length})`}
              </button>
            ) : null}
            <span className="wk-spacer" />
            {anySet && (
              <button className="wk-btn small ghost" onClick={reset} disabled={!!saving}>
                Reset permissions
              </button>
            )}
          </div>
          {view.isPrivate && <p className="wk-small wk-muted">In a private window, your choices last until you close it.</p>}
          {changed && (
            <p className="wk-small wk-muted">
              Takes effect the next time the site asks.{' '}
              <button className="sec-link" onClick={() => browser().openUrl(site.url, { newTab: false })}>
                Reload the page
              </button>{' '}
              to apply it now.
            </p>
          )}
        </>
      )}
    </section>
  );
}

// ---------- cookies & site data ----------

function SiteData({ site, partition }: { site: Site; partition: string }) {
  const data = useAsync(() => sec.siteData(partition, site.origin), [partition, site.origin]);
  const [confirming, setConfirming] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cleared, setCleared] = useState(false);
  const where = site.isPrivate ? 'this private window' : partitionLabel(partition).type === 'personal' ? 'your Personal identity' : 'this identity';

  async function clear() {
    setClearing(true);
    setError(null);
    try {
      const res = await sec.clearSiteData(partition, site.origin);
      toast(`Cleared ${res.removed} cookie${res.removed === 1 ? '' : 's'} and site data for ${res.site}`);
      setConfirming(false);
      setCleared(true);
      await data.reload();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setClearing(false);
    }
  }

  return (
    <section className="sec-pop-section">
      <h3>Cookies and site data</h3>
      {data.loading && !data.data && <Spinner label="Counting cookies…" />}
      {data.error ? <ErrorNote error={errorMessage(data.error)} /> : null}
      {data.data && (
        <div className="sec-conn">
          <Cookie size={16} className="wk-muted" />
          <div>
            <p>
              {data.data.cookies} cookie{data.data.cookies === 1 ? '' : 's'} for {data.data.site}
            </p>
            <p className="wk-small wk-muted">In {where}.</p>
          </div>
        </div>
      )}
      {!confirming ? (
        <div className="sec-row">
          <button className="wk-btn small" onClick={() => setConfirming(true)} disabled={!data.data?.available}>
            Clear cookies and site data…
          </button>
          {cleared && (
            <button className="wk-btn small ghost" onClick={() => browser().openUrl(site.url, { newTab: false })}>
              <RotateCw size={13} /> Reload page
            </button>
          )}
        </div>
      ) : (
        <div className="sec-confirm">
          <p className="wk-small">
            You'll be signed out of {data.data?.site ?? site.host} in {where}. Its cookies and the data it stored on this computer (local storage, IndexedDB, service workers, caches) are removed.
          </p>
          {error && <p className="wk-error">{error}</p>}
          <div className="sec-row">
            <span className="wk-spacer" />
            <button className="wk-btn small" onClick={() => setConfirming(false)} disabled={clearing}>
              Cancel
            </button>
            <button className="wk-btn small primary" onClick={clear} disabled={clearing}>
              {clearing ? <Spinner /> : 'Clear data'}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

// ---------- trackers ----------

function Trackers({ site }: { site: Site }) {
  const [adblock, setAdblock] = useState(() => browser().settings().adblock === true);
  const [busy, setBusy] = useState(false);
  return (
    <section className="sec-pop-section">
      <h3>Trackers</h3>
      <div className="sec-conn">
        <Shield size={16} className={adblock ? 'sec-ok' : 'wk-muted'} />
        <div>
          {adblock ? (
            <p>
              {site.blocked} ad{site.blocked === 1 ? '' : 's'} and tracker{site.blocked === 1 ? '' : 's'} blocked on this page
            </p>
          ) : (
            <>
              <p>Ad and tracker blocking is off.</p>
              <button
                className="sec-link wk-small"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const s = await browser().setSetting({ adblock: true });
                    setAdblock(s.adblock === true);
                    toast('Blocking ads & trackers on new page loads');
                  } catch {
                    toast("Couldn't change the setting");
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Turn it on
              </button>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
