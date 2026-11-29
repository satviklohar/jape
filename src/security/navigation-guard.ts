import { app, net, webContents as allWebContents, type WebContents } from 'electron';
import { randomBytes } from 'node:crypto';
import type { UiIpc } from '../core/ui-ipc';
import type { KeyValueStore } from '../database/kv';
import type { WebSessions } from '../browser/web-sessions';
import type { SettingsStore } from '../settings/settings';
import { exceptionSiteFor, HTTPS_EXCEPTIONS_KEY, HTTPS_TIMEOUT_MS, isHttpsFallbackError, normalizeHost, sanitizeExceptions, upgradeFor, urlHost } from './https-rules';
import { buildHttpsInterstitial, interstitialUrl, readInterstitial, type HttpsFailure } from './https-interstitial';
import { cacheKey, createSafeBrowsingClient, shouldCheck, type FetchLike, type ThreatType } from './safe-browsing';
import { buildSafeBrowsingInterstitial } from './safe-browsing-page';
import { createSbKeyStore, type SbKeySource } from './safe-browsing-key';
import { onDownloadWarned } from './download-events';

export const STATS_KEY = 'sec.stats';
/** How long "Continue anyway" on a Safe Browsing warning lets that exact address load. */
export const SB_ALLOW_MS = 60 * 60_000;

export interface SecurityStats {
  httpsUpgrades: number;
  unsafeBlocked: number;
  downloadsWarned: number;
}

export interface SbStatus {
  enabled: boolean;
  configured: boolean;
  source: SbKeySource;
  error?: string;
}

interface Upgrade {
  httpUrl: string;
  httpsUrl: string;
  host: string;
  /** Upgrades in a row caused by redirects (stops https→http→https… loops). */
  hops: number;
  /** URLs of this attempt, the https one and the redirects it followed. */
  chain: Set<string>;
  timer: NodeJS.Timeout;
}

/**
 * HTTPS-Only mode and Safe Browsing (phishing/malware) for every web page (channels sec:*).
 *
 * Every main-frame navigation of a web page (tabs, Peek, Web panels, private windows, identities;
 * never Jape's own UI) goes through here:
 *  1. HTTPS-Only (setting httpsOnly): an http:// address on the public internet is replaced by its
 *     https:// version. Link clicks and redirects are cancelled before any request goes out;
 *     address-bar and history loads are replaced as soon as Chromium starts them. If the secure
 *     version fails (refused, bad certificate, TLS error, 10 s without an answer, or a redirect
 *     straight back to http://), the tab shows a warning page whose link continues over http —
 *     following that link (and only that) adds the host to the exception list.
 *  2. Safe Browsing (setting safeBrowsing + an API key): the address is looked up with Google's
 *     Lookup API while the page loads (never holding it up; 3 s timeout, fail open, 30 min cache).
 *     A listed page is replaced by a red warning; its "Continue anyway" link allows that exact
 *     address for an hour.
 *
 * The Focus guard (focus/focus-ipc.ts) watches the same navigations. They don't conflict: an
 * http:// address is upgraded first and Focus then blocks the https:// load; both replace pages
 * with data: URLs, which this guard ignores.
 */
export function registerNavigationGuard(ipc: UiIpc, deps: { kv: KeyValueStore; sessions: WebSessions; settings: SettingsStore; ui: () => WebContents | null }): void {
  const { kv, sessions, settings, ui } = deps;
  const nonce = randomBytes(16).toString('hex'); // marks Jape's own warning pages for this launch
  const keys = createSbKeyStore(kv);
  // A saved key is decrypted (asynchronously) once, on first use; an environment key is known at once.
  let keyCache: string | null | undefined; // undefined: the saved key hasn't been read yet
  let keyRead: Promise<string | null> | null = null;
  let keyVersion = 0; // bumped when the key is saved or cleared, so an older read is dropped
  const keyKnown = () => !!keys.fromEnv() || keyCache !== undefined;
  function loadKey(): Promise<string | null> {
    const env = keys.fromEnv();
    if (env) return Promise.resolve(env);
    if (keyCache !== undefined) return Promise.resolve(keyCache);
    if (!keyRead) {
      const version = keyVersion;
      keyRead = keys
        .get()
        .catch(() => null)
        .then((key) => {
          if (version === keyVersion) keyCache = key;
          return key;
        });
    }
    return keyRead;
  }
  function forgetKey(): void {
    keyVersion++;
    keyCache = undefined;
    keyRead = null;
  }
  /** The key, if already known; otherwise starts reading it and answers null for now. */
  const apiKey = (): string | null => {
    if (keyKnown()) return keys.fromEnv() ?? keyCache ?? null;
    void loadKey();
    return null;
  };
  const sb = createSafeBrowsingClient({
    fetch: ((url, init) => net.fetch(url, { ...init, cache: 'no-store', credentials: 'omit' } as RequestInit)) as FetchLike,
    getKey: apiKey,
    clientVersion: app.getVersion(),
  });

  let exceptions = sanitizeExceptions(kv.get(HTTPS_EXCEPTIONS_KEY, []));
  const stats: SecurityStats = { httpsUpgrades: 0, unsafeBlocked: 0, downloadsWarned: 0, ...cleanStats(kv.get(STATS_KEY, {})) };

  const upgrades = new Map<number, Upgrade>(); // webContents id → https attempt in progress
  const recentUpgrades = new Map<number, { host: string; times: number[] }>();
  const sbChain = new Map<number, Set<string>>(); // webContents id → cache keys of the navigation being checked
  const sbAllowed = new Map<string, number>(); // cache key → allowed until
  const staleEntry = new Map<number, string>(); // webContents id → history entry to drop once the warning shows
  const guarded = new WeakSet<WebContents>();
  let reportedError: string | null = null; // last Safe Browsing problem the UI was told about

  const notify = (kind: 'stats' | 'httpsExceptions' | 'sb') => ui()?.send('sec:changed', { kind });
  const httpsOnly = () => settings.get().httpsOnly;
  const sbEnabled = () => settings.get().safeBrowsing;

  function bump(stat: keyof SecurityStats): void {
    stats[stat]++;
    kv.set(STATS_KEY, stats);
    notify('stats');
  }

  function saveExceptions(next: string[]): string[] {
    exceptions = sanitizeExceptions(next);
    kv.set(HTTPS_EXCEPTIONS_KEY, exceptions);
    notify('httpsExceptions');
    return exceptions;
  }

  const isWebPage = (wc: WebContents) => {
    if (wc.isDestroyed()) return false;
    const type = wc.getType();
    return (type === 'webview' || type === 'window') && sessions.isWebSession(wc.session);
  };

  // ---------- warning pages ----------

  function showInterstitial(wc: WebContents, page: string, stale: string | null): void {
    clearUpgrade(wc.id);
    sbChain.delete(wc.id);
    const key = stale ? cacheKey(stale) : null;
    if (key) staleEntry.set(wc.id, key);
    else staleEntry.delete(wc.id);
    // Replace the navigation once Chromium has finished starting it (as the Focus guard does).
    setImmediate(() => {
      if (wc.isDestroyed()) return;
      wc.stop();
      wc.loadURL(page).catch(() => {}); // ERR_ABORTED if the user navigates again first
    });
  }

  /**
   * Once a warning page shows, drop the history entry right before it when that is the page it
   * replaced (the failed https:// attempt, or a dangerous page that had already appeared), so Back
   * leads to where the user came from instead of straight back into the warning.
   */
  function dropStaleEntry(wc: WebContents): void {
    const key = staleEntry.get(wc.id);
    staleEntry.delete(wc.id);
    if (!key) return;
    try {
      const history = wc.navigationHistory;
      const index = history.getActiveIndex() - 1;
      const entry = index >= 0 ? history.getEntryAtIndex(index) : null;
      if (entry && cacheKey(entry.url) === key) history.removeEntryAtIndex(index);
    } catch {
      // older history API or a destroyed page: Back just shows the error page once more
    }
  }

  function httpsFailed(wc: WebContents, attempt: { httpUrl: string; host: string }, failure: HttpsFailure, stale: string | null): void {
    showInterstitial(wc, interstitialUrl(buildHttpsInterstitial({ nonce, httpUrl: attempt.httpUrl, host: attempt.host, failure })), stale);
  }

  function blockUnsafe(wc: WebContents, url: string, threat: ThreatType): void {
    bump('unsafeBlocked');
    showInterstitial(wc, interstitialUrl(buildSafeBrowsingInterstitial({ nonce, url, host: urlHost(url), threat })), url);
  }

  /** A click on a warning page's continue link (the pages have no scripts; nothing else can navigate them). */
  function continuedFrom(fromUrl: string, url: string): void {
    const info = readInterstitial(fromUrl);
    if (!info || info.nonce !== nonce) return;
    if (info.kind === 'https' && /^http:/i.test(url) && urlHost(url) === normalizeHost(info.host)) {
      const site = exceptionSiteFor(urlHost(url));
      if (!exceptions.includes(site)) saveExceptions([...exceptions, site]);
    } else if (info.kind === 'sb') {
      const key = cacheKey(url);
      if (key && key === cacheKey(info.target)) sbAllowed.set(key, Date.now() + SB_ALLOW_MS);
    }
  }

  // ---------- HTTPS-Only ----------

  function clearUpgrade(id: number): void {
    const up = upgrades.get(id);
    if (!up) return;
    clearTimeout(up.timer);
    upgrades.delete(id);
  }

  /** True when this page keeps being sent back to http:// for the same host (e.g. by a script). */
  function looping(id: number, host: string): boolean {
    const now = Date.now();
    const prev = recentUpgrades.get(id);
    const times = prev && prev.host === host ? prev.times.filter((t) => now - t < 5_000) : [];
    times.push(now);
    recentUpgrades.set(id, { host, times });
    return times.length > 5; // six in five seconds: faster than anyone clicks links
  }

  /** True when `url` is the https:// attempt itself or one of its redirects (Chromium may spell URLs slightly differently). */
  const isPartOf = (up: Upgrade, url: string) => /^https:/i.test(url) && (up.chain.has(url) || urlHost(url) === up.host);

  function startUpgrade(wc: WebContents, httpUrl: string, httpsUrl: string, hops: number): void {
    const id = wc.id;
    const host = urlHost(httpUrl);
    clearUpgrade(id);
    sbChain.delete(id);
    if (looping(id, host)) return httpsFailed(wc, { httpUrl, host }, { kind: 'redirect' }, null);
    const up: Upgrade = {
      httpUrl,
      httpsUrl,
      host,
      hops,
      chain: new Set([httpsUrl]),
      timer: setTimeout(() => {
        if (upgrades.get(id) === up && !wc.isDestroyed()) httpsFailed(wc, up, { kind: 'timeout' }, null);
      }, HTTPS_TIMEOUT_MS),
    };
    upgrades.set(id, up);
    setImmediate(() => {
      if (wc.isDestroyed() || upgrades.get(id) !== up) return;
      wc.loadURL(httpsUrl).catch(() => {}); // failures arrive as did-fail-load
    });
  }

  function onLoadFailed(wc: WebContents, code: number, description: string, validatedUrl: string, isMainFrame: boolean): void {
    const up = upgrades.get(wc.id);
    if (!isMainFrame || !up) return;
    if (code === -3) {
      // The secure attempt was stopped (or replaced). The http:// load it replaced also reports -3: ignore that one.
      if (isPartOf(up, validatedUrl)) clearUpgrade(wc.id);
      return;
    }
    if (!isHttpsFallbackError(code)) return clearUpgrade(wc.id); // offline / no DNS: the normal error page
    httpsFailed(wc, up, { kind: 'error', code, description }, validatedUrl || up.httpsUrl);
  }

  // ---------- Safe Browsing ----------

  function isAllowed(key: string): boolean {
    const until = sbAllowed.get(key);
    if (until === undefined) return false;
    if (until > Date.now()) return true;
    sbAllowed.delete(key);
    return false;
  }

  /** A listed address already known (cache), checked before a link click sends any request. */
  function knownThreat(url: string): ThreatType | null {
    if (!sbEnabled() || !apiKey() || !shouldCheck(url)) return null;
    const key = cacheKey(url);
    return key && !isAllowed(key) ? (sb.cached(url) ?? null) : null;
  }

  function checkPage(wc: WebContents, url: string, redirect: boolean): void {
    const id = wc.id;
    if (!redirect) sbChain.delete(id);
    if (!sbEnabled() || !shouldCheck(url)) return;
    if (!keyKnown()) {
      // The saved key is still being read (first check since launch or since it changed): check
      // this page once it's known, if the tab hasn't moved on meanwhile.
      const chain = sbChain.get(id) ?? new Set<string>();
      sbChain.set(id, chain);
      void loadKey().then((k) => {
        if (k && !wc.isDestroyed() && sbChain.get(id) === chain) checkPage(wc, url, true);
      });
      return;
    }
    if (!apiKey()) return;
    const key = cacheKey(url);
    if (!key || isAllowed(key)) return;
    const chain = sbChain.get(id) ?? new Set<string>();
    chain.add(key);
    sbChain.set(id, chain);
    const cached = sb.cached(url);
    if (cached) return blockUnsafe(wc, url, cached);
    if (cached === null) return; // checked recently, not listed
    sb.check(url)
      .then((threat) => {
        // Only if the page is still on (or loading) that address and nothing changed meanwhile.
        if (!threat || wc.isDestroyed() || sbChain.get(id) !== chain || !sbEnabled() || isAllowed(key)) return;
        blockUnsafe(wc, url, threat);
      })
      .catch(() => {})
      .finally(() => {
        if (sb.lastError() !== reportedError) {
          reportedError = sb.lastError();
          notify('sb');
        }
      });
  }

  // ---------- navigation events ----------

  function guard(wc: WebContents): void {
    if (guarded.has(wc)) return;
    const type = wc.getType();
    if (type !== 'webview' && type !== 'window') return;
    guarded.add(wc);
    const id = wc.id;

    // Renderer-initiated (link clicks, scripts): can be cancelled before any request is sent.
    wc.on('will-navigate', (e) => {
      if (!e.isMainFrame || e.isSameDocument || !isWebPage(wc)) return;
      continuedFrom(initiatorUrl(e) ?? wc.getURL(), e.url);
      const httpsUrl = httpsOnly() ? upgradeFor(e.url, exceptions) : null;
      if (httpsUrl) {
        e.preventDefault();
        return startUpgrade(wc, e.url, httpsUrl, 0);
      }
      const threat = knownThreat(e.url);
      if (threat) {
        e.preventDefault();
        blockUnsafe(wc, e.url, threat);
      }
    });

    // Every navigation, including address bar, bookmarks, history and reloads.
    wc.on('did-start-navigation', (e) => {
      if (!e.isMainFrame || e.isSameDocument || !isWebPage(wc)) return;
      const url = e.url;
      if (url.startsWith('data:')) {
        // A warning page (ours or Focus's) replaces whatever was loading.
        clearUpgrade(id);
        sbChain.delete(id);
        return;
      }
      const from = initiatorUrl(e);
      if (from) continuedFrom(from, url);
      const up = upgrades.get(id);
      if (up && !isPartOf(up, url)) clearUpgrade(id); // went somewhere else meanwhile
      const httpsUrl = httpsOnly() ? upgradeFor(url, exceptions) : null;
      if (httpsUrl) return startUpgrade(wc, url, httpsUrl, 0);
      checkPage(wc, url, false);
    });

    // Server redirects: http:// targets are upgraded too, unless that's where https:// sent us.
    wc.on('will-redirect', (e) => {
      if (!e.isMainFrame || !isWebPage(wc)) return;
      const up = upgrades.get(id);
      const httpsUrl = httpsOnly() ? upgradeFor(e.url, exceptions) : null;
      if (!httpsUrl) {
        up?.chain.add(e.url);
        return;
      }
      e.preventDefault();
      const host = urlHost(e.url);
      if (up && (host === up.host || up.chain.has(httpsUrl) || up.hops >= 3)) httpsFailed(wc, { httpUrl: e.url, host }, { kind: 'redirect' }, null);
      else startUpgrade(wc, e.url, httpsUrl, (up?.hops ?? 0) + 1);
    });

    wc.on('did-redirect-navigation', (e) => {
      if (!e.isMainFrame || e.isSameDocument || !isWebPage(wc)) return;
      upgrades.get(id)?.chain.add(e.url);
      checkPage(wc, e.url, true);
    });

    wc.on('did-navigate', (_e, url) => {
      if (!isWebPage(wc)) return;
      const up = upgrades.get(id);
      if (up) {
        if (/^https:/i.test(url)) bump('httpsUpgrades');
        clearUpgrade(id);
      }
      const info = readInterstitial(url);
      if (info && info.nonce === nonce) dropStaleEntry(wc);
    });

    wc.on('did-fail-provisional-load', (_e, code, description, validatedUrl, isMainFrame) => onLoadFailed(wc, code, description, validatedUrl, isMainFrame));
    wc.on('did-fail-load', (_e, code, description, validatedUrl, isMainFrame) => onLoadFailed(wc, code, description, validatedUrl, isMainFrame));

    wc.once('destroyed', () => {
      clearUpgrade(id);
      recentUpgrades.delete(id);
      sbChain.delete(id);
      staleEntry.delete(id);
    });
  }

  app.on('web-contents-created', (_e, wc) => guard(wc));
  for (const wc of allWebContents.getAllWebContents()) guard(wc);

  settings.onChange((s, changed) => {
    if (changed.includes('httpsOnly') && !s.httpsOnly) for (const id of [...upgrades.keys()]) clearUpgrade(id);
    if (changed.includes('safeBrowsing') && !s.safeBrowsing) sbChain.clear();
    if (changed.includes('safeBrowsing')) notify('sb');
  });
  onDownloadWarned(() => bump('downloadsWarned'));

  // ---------- IPC ----------

  async function sbStatus(): Promise<SbStatus> {
    const source = keys.source();
    const key = source ? await loadKey() : null;
    let error = sb.lastError();
    if (source === 'saved' && !key) error = 'Jape can\'t read the saved key (the Keychain entry changed or isn\'t available). Save it again.';
    return { enabled: sbEnabled(), configured: !!key, source, ...(error ? { error } : {}) };
  }

  ipc.handle('sec:httpsExceptions', () => exceptions);
  ipc.handle('sec:removeHttpsException', (host: unknown) => saveExceptions(exceptions.filter((h) => h !== normalizeHost(host))));
  ipc.handle('sec:stats', () => ({ ...stats }));
  ipc.handle('sec:sbStatus', sbStatus);
  ipc.handle('sec:sbSaveKey', async (key: unknown) => {
    const result = await keys.save(key);
    if (!result.error) {
      forgetKey();
      sb.reset();
      notify('sb');
    }
    return { ...result, status: await sbStatus() };
  });
  ipc.handle('sec:sbClearKey', async () => {
    await keys.clear();
    forgetKey();
    sb.reset();
    notify('sb');
    return sbStatus();
  });
}

/** The URL of the frame that started a navigation, when a page (not the browser) started it. */
function initiatorUrl(e: { initiator?: { url: string } | null }): string | null {
  try {
    return e.initiator?.url || null;
  } catch {
    return null; // the frame is gone
  }
}

function cleanStats(raw: unknown): Partial<SecurityStats> {
  const out: Partial<SecurityStats> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const k of ['httpsUpgrades', 'unsafeBlocked', 'downloadsWarned'] as const) {
    const v = (raw as Record<string, unknown>)[k];
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) out[k] = Math.floor(v);
  }
  return out;
}
