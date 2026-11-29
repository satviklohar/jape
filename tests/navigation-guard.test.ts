import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const electron = vi.hoisted(() => ({
  appListeners: [] as ((e: unknown, wc: unknown) => void)[],
  fetch: vi.fn(),
}));
vi.mock('electron', () => ({
  app: { on: (_name: string, fn: (e: unknown, wc: unknown) => void) => electron.appListeners.push(fn), getVersion: () => '0.0.0-test' },
  net: { fetch: electron.fetch },
  webContents: { getAllWebContents: () => [] },
  safeStorage: {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (s: string) => Buffer.from(`enc:${s}`),
    decryptStringAsync: async (b: Buffer) => ({ result: b.toString().replace(/^enc:/, ''), shouldReEncrypt: false }),
  },
}));

import {
  hasHttpsException,
  httpsUpgradeUrl,
  isHttpsFallbackError,
  isLocalOrPrivateHost,
  normalizeHost,
  sanitizeExceptions,
  upgradeFor,
  HTTPS_EXCEPTIONS_KEY,
  HTTPS_TIMEOUT_MS,
} from '../src/security/https-rules';
import { buildHttpsInterstitial, interstitialUrl, isInterstitialUrl, readInterstitial } from '../src/security/https-interstitial';
import { isBlockPageUrl } from '../src/focus/block-page';
import { registerNavigationGuard, STATS_KEY } from '../src/security/navigation-guard';
import { createSettingsStore } from '../src/settings/settings';
import { memoryDb } from './helpers';

describe('which hosts are local', () => {
  it('treats this computer and private networks as local', () => {
    for (const h of [
      'localhost',
      'LOCALHOST.',
      'app.localhost',
      'printer.local',
      'nas.home.arpa',
      'router',
      '127.0.0.1',
      '127.8.9.10',
      '10.0.0.1',
      '10.255.255.255',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.1.20',
      '169.254.1.1',
      '100.64.0.1',
      '0.0.0.0',
      '::1',
      '[::1]',
      'fd12:3456::1',
      'fe80::1',
      '::ffff:192.168.0.1',
    ]) {
      expect(isLocalOrPrivateHost(h), h).toBe(true);
    }
  });

  it('treats public hosts and look-alikes as public', () => {
    for (const h of ['example.com', 'neverssl.com', 'localhost.com', 'mylocal.net', '172.15.0.1', '172.32.0.1', '192.169.0.1', '11.0.0.1', '8.8.8.8', '2001:4860::8888', '::ffff:8.8.8.8', 'local.example.com']) {
      expect(isLocalOrPrivateHost(h), h).toBe(false);
    }
  });

  it('normalizes hosts', () => {
    expect(normalizeHost(' Example.COM. ')).toBe('example.com');
    expect(normalizeHost('[::1]')).toBe('::1');
  });
});

describe('https upgrade URLs', () => {
  it('keeps host, port, path, query and hash', () => {
    expect(httpsUpgradeUrl('http://example.com')).toBe('https://example.com/');
    expect(httpsUpgradeUrl('http://example.com:80/a?b=1#c')).toBe('https://example.com/a?b=1#c');
    expect(httpsUpgradeUrl('http://example.com:8080/x')).toBe('https://example.com:8080/x');
    expect(httpsUpgradeUrl('http://user:pw@example.com/')).toBe('https://user:pw@example.com/');
    expect(httpsUpgradeUrl('https://example.com/')).toBeNull();
    expect(httpsUpgradeUrl('not a url')).toBeNull();
  });

  it('only upgrades public http:// pages without an exception', () => {
    expect(upgradeFor('http://neverssl.com/', [])).toBe('https://neverssl.com/');
    expect(upgradeFor('HTTP://Example.com/Path', [])).toBe('https://example.com/Path');
    expect(upgradeFor('http://neverssl.com/', ['neverssl.com'])).toBeNull();
    expect(upgradeFor('http://www.neverssl.com/', ['neverssl.com'])).toBeNull(); // exceptions cover the whole site
    expect(upgradeFor('http://notneverssl.com/', ['neverssl.com'])).toBe('https://notneverssl.com/');
    expect(upgradeFor('http://localhost:3000/', [])).toBeNull();
    expect(upgradeFor('http://192.168.1.1/', [])).toBeNull();
    expect(upgradeFor('http://[::1]:8080/', [])).toBeNull();
    expect(upgradeFor('https://example.com/', [])).toBeNull();
    expect(upgradeFor('data:text/html,hi', [])).toBeNull();
    expect(upgradeFor('about:blank', [])).toBeNull();
  });

  it('cleans exception lists', () => {
    expect(sanitizeExceptions(['Example.com', 'example.com.', 'a b', 42, null, '', 'neverssl.com', '<script>'])).toEqual(['example.com', 'neverssl.com']);
    expect(sanitizeExceptions('example.com')).toEqual([]);
    expect(hasHttpsException('EXAMPLE.com', ['example.com'])).toBe(true);
    expect(hasHttpsException('sub.example.com', ['example.com'])).toBe(true);
    expect(hasHttpsException('badexample.com', ['example.com'])).toBe(false);
  });

  it('only falls back for https-specific errors', () => {
    expect(isHttpsFallbackError(-102)).toBe(true); // refused
    expect(isHttpsFallbackError(-202)).toBe(true); // cert authority invalid
    expect(isHttpsFallbackError(-107)).toBe(true); // SSL protocol error
    expect(isHttpsFallbackError(-3)).toBe(false); // aborted
    expect(isHttpsFallbackError(-105)).toBe(false); // no DNS: http would fail too
    expect(isHttpsFallbackError(-106)).toBe(false); // offline
  });
});

describe('HTTPS warning page', () => {
  const nasty = `evil"><script>alert(1)</script>.com`;

  it('escapes everything and has no scripts', () => {
    const html = buildHttpsInterstitial({ nonce: 'n1', httpUrl: `http://x.com/?q="><img src=x onerror=alert(1)>`, host: nasty, failure: { kind: 'error', code: -202, description: '<b>ERR</b>' } });
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<b>ERR');
    expect(html).toContain(`default-src 'none'`);
    expect(html).toContain("This site doesn't support a secure connection");
    expect(html).toContain('(not secure)</a>');
    expect(html).toContain("certificate isn't valid");
  });

  it('round-trips its marker through a data: URL', () => {
    const target = 'http://example.com/a?b=1&c="2"';
    const url = interstitialUrl(buildHttpsInterstitial({ nonce: 'abc123', httpUrl: target, host: 'example.com', failure: { kind: 'timeout' } }));
    expect(url.startsWith('data:text/html;charset=utf-8,')).toBe(true);
    expect(isInterstitialUrl(url)).toBe(true);
    expect(readInterstitial(url)).toEqual({ kind: 'https', nonce: 'abc123', target, host: 'example.com' });
    expect(isBlockPageUrl(url)).toBe(false); // not mistaken for the Focus block page
  });

  it('rejects other pages and non-http continue targets', () => {
    expect(readInterstitial('https://example.com/')).toBeNull();
    expect(readInterstitial('data:text/html,<meta name="jape-interstitial" content="https">')).toBeNull();
    const js = buildHttpsInterstitial({ nonce: 'n', httpUrl: 'javascript:alert(1)', host: 'x', failure: { kind: 'redirect' } });
    expect(js).not.toContain('javascript:');
    expect(js).not.toContain('<a href');
  });
});

// ---------- the guard itself, with fake pages ----------

class FakePage extends EventEmitter {
  static next = 1;
  id = FakePage.next++;
  url = 'about:blank';
  loads: string[] = [];
  stops = 0;
  destroyed = false;
  entries: string[] = [];
  active = -1;
  constructor(public session: object, private type = 'webview') {
    super();
  }
  getType = () => this.type;
  isDestroyed = () => this.destroyed;
  getURL = () => this.url;
  stop = () => void this.stops++;
  loadURL = (url: string) => {
    this.loads.push(url);
    return Promise.resolve();
  };
  navigationHistory = {
    getActiveIndex: () => this.active,
    getEntryAtIndex: (i: number) => (this.entries[i] === undefined ? null : { url: this.entries[i], title: '' }),
    removeEntryAtIndex: (i: number) => {
      if (i === this.active) return false;
      this.entries.splice(i, 1);
      this.active--;
      return true;
    },
  };
  /** Simulates a navigation starting; returns whether something prevented it. */
  nav(event: 'will-navigate' | 'did-start-navigation' | 'will-redirect' | 'did-redirect-navigation', url: string, initiatorUrl?: string): boolean {
    let prevented = false;
    this.emit(event, { url, isMainFrame: true, isSameDocument: false, initiator: initiatorUrl ? { url: initiatorUrl } : null, preventDefault: () => (prevented = true) });
    return prevented;
  }
  commit(url: string, emit = true): void {
    this.url = url;
    this.entries = this.entries.slice(0, this.active + 1);
    this.entries.push(url);
    this.active = this.entries.length - 1;
    if (emit) this.emit('did-navigate', {}, url, 200, 'OK');
  }
  fail(url: string, code: number, description = 'ERR'): void {
    this.commit(url, false); // Chromium commits an error page for the failed URL (no did-navigate for those)
    this.emit('did-fail-provisional-load', {}, code, description, url, true);
    this.emit('did-fail-load', {}, code, description, url, true);
  }
  get lastLoad(): string | undefined {
    return this.loads[this.loads.length - 1];
  }
}

function setUp(patch: Record<string, unknown> = {}) {
  const { kv } = memoryDb();
  const settings = createSettingsStore(kv);
  settings.update(patch);
  const webSession = {};
  const handlers = new Map<string, (...a: unknown[]) => unknown>();
  const sent: [string, unknown][] = [];
  const ipc = { handle: (c: string, fn: (...a: unknown[]) => unknown) => handlers.set(c, fn), listen: () => {} };
  const sessions = { isWebSession: (s: object) => s === webSession };
  registerNavigationGuard(ipc as never, { kv, sessions: sessions as never, settings, ui: () => ({ send: (c: string, p: unknown) => sent.push([c, p]) }) as never });
  const page = () => {
    const p = new FakePage(webSession);
    for (const l of electron.appListeners) l({}, p);
    return p;
  };
  return { kv, settings, handlers, sent, page, call: (c: string, ...a: unknown[]) => handlers.get(c)!(...a) };
}

const flush = () => vi.advanceTimersByTimeAsync(0);

describe('navigation guard: HTTPS-Only', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    electron.appListeners.length = 0;
    electron.fetch.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it('cancels http:// link clicks and loads https:// instead', async () => {
    const g = setUp();
    const p = g.page();
    expect(p.nav('will-navigate', 'http://example.com/a')).toBe(true);
    await flush();
    expect(p.loads).toEqual(['https://example.com/a']);
    p.nav('did-start-navigation', 'https://example.com/a');
    p.commit('https://example.com/a');
    expect(g.call('sec:stats')).toMatchObject({ httpsUpgrades: 1 });
    expect(g.kv.get(STATS_KEY, {})).toMatchObject({ httpsUpgrades: 1 });
  });

  it('replaces typed http:// loads, but leaves local addresses alone', async () => {
    const g = setUp();
    const p = g.page();
    p.nav('did-start-navigation', 'http://example.com/');
    p.nav('did-start-navigation', 'http://localhost:3000/');
    p.nav('did-start-navigation', 'http://192.168.0.1/');
    await flush();
    expect(p.loads).toEqual([]); // the example.com attempt was replaced by the local loads before it ran
    p.nav('did-start-navigation', 'http://example.com/');
    await flush();
    expect(p.loads).toEqual(['https://example.com/']);
  });

  it('ignores pages outside web sessions and does nothing when the setting is off', async () => {
    const g = setUp({ httpsOnly: false });
    const p = g.page();
    expect(p.nav('will-navigate', 'http://example.com/')).toBe(false);
    p.nav('did-start-navigation', 'http://example.com/');
    await flush();
    expect(p.loads).toEqual([]);
    g.settings.update({ httpsOnly: true }); // reacts to changes
    expect(p.nav('will-navigate', 'http://example.com/')).toBe(true);

    const own = new FakePage({}); // Jape's UI session
    for (const l of electron.appListeners) l({}, own);
    expect(own.nav('will-navigate', 'http://example.com/')).toBe(false);
  });

  it('shows the warning when https fails, and its link adds an exception', async () => {
    const g = setUp();
    const p = g.page();
    p.commit('https://start.example/');
    p.nav('did-start-navigation', 'http://neverssl.com/');
    await flush();
    p.nav('did-start-navigation', 'https://neverssl.com/');
    p.fail('https://neverssl.com/', -102, 'ERR_CONNECTION_REFUSED');
    await flush();
    const warning = p.lastLoad!;
    const info = readInterstitial(warning)!;
    expect(info).toMatchObject({ kind: 'https', host: 'neverssl.com', target: 'http://neverssl.com/' });
    expect(decodeURIComponent(warning)).toContain('ERR_CONNECTION_REFUSED');

    // The warning commits; the failed https entry before it is dropped so Back goes to start.example.
    p.nav('did-start-navigation', warning);
    p.commit(warning);
    expect(p.entries).toEqual(['https://start.example/', warning]);

    // Typing the http address again while the warning shows is not "continue".
    p.nav('did-start-navigation', 'http://neverssl.com/');
    expect(g.call('sec:httpsExceptions')).toEqual([]);
    await flush();
    p.commit(warning);

    // Clicking the link is.
    expect(p.nav('will-navigate', 'http://neverssl.com/', warning)).toBe(false);
    expect(g.call('sec:httpsExceptions')).toEqual(['neverssl.com']);
    expect(g.kv.get(HTTPS_EXCEPTIONS_KEY, [])).toEqual(['neverssl.com']);
    expect(p.nav('did-start-navigation', 'http://neverssl.com/', warning)).toBe(false);
    expect(g.call('sec:removeHttpsException', 'NeverSSL.com')).toEqual([]);
  });

  it('does not accept a forged warning page as the source of a click', async () => {
    const g = setUp();
    const p = g.page();
    const forged = interstitialUrl(buildHttpsInterstitial({ nonce: 'guessed', httpUrl: 'http://bank.com/', host: 'bank.com', failure: { kind: 'timeout' } }));
    p.commit(forged);
    expect(p.nav('will-navigate', 'http://bank.com/', forged)).toBe(true);
    expect(g.call('sec:httpsExceptions')).toEqual([]);
  });

  it('gives up after a redirect straight back to http, and after the timeout', async () => {
    const g = setUp();
    const p = g.page();
    p.nav('did-start-navigation', 'http://loop.com/');
    await flush();
    p.nav('did-start-navigation', 'https://loop.com/');
    expect(p.nav('will-redirect', 'http://loop.com/')).toBe(true);
    await flush();
    expect(readInterstitial(p.lastLoad!)).toMatchObject({ kind: 'https', target: 'http://loop.com/' });
    expect(decodeURIComponent(p.lastLoad!)).toContain('straight back');

    const q = g.page();
    q.nav('did-start-navigation', 'http://slow.com/');
    await flush();
    q.nav('did-start-navigation', 'https://slow.com/');
    await vi.advanceTimersByTimeAsync(HTTPS_TIMEOUT_MS - 100);
    expect(q.loads).toEqual(['https://slow.com/']);
    await vi.advanceTimersByTimeAsync(200);
    expect(readInterstitial(q.lastLoad!)).toMatchObject({ kind: 'https', host: 'slow.com' });
    expect(q.stops).toBeGreaterThan(0);
  });

  it('upgrades an https page redirecting to a different http host, and lets DNS errors through', async () => {
    const g = setUp();
    const p = g.page();
    p.nav('did-start-navigation', 'https://a.com/');
    expect(p.nav('will-redirect', 'http://b.com/x')).toBe(true);
    await flush();
    expect(p.lastLoad).toBe('https://b.com/x');
    p.nav('did-start-navigation', 'https://b.com/x');
    p.fail('https://b.com/x', -105, 'ERR_NAME_NOT_RESOLVED');
    await vi.advanceTimersByTimeAsync(HTTPS_TIMEOUT_MS + 10);
    expect(p.lastLoad).toBe('https://b.com/x'); // the normal error page, no HTTPS warning
  });

  it('stops a page that keeps sending itself back to http://', async () => {
    const g = setUp();
    const p = g.page();
    for (let i = 0; i < 5; i++) {
      expect(p.nav('will-navigate', 'http://bounce.com/')).toBe(true);
      await flush();
      p.nav('did-start-navigation', 'https://bounce.com/');
      p.commit('https://bounce.com/');
    }
    expect(p.loads.filter((u) => u === 'https://bounce.com/')).toHaveLength(5);
    p.nav('will-navigate', 'http://bounce.com/');
    await flush();
    expect(readInterstitial(p.lastLoad!)).toMatchObject({ kind: 'https', host: 'bounce.com' });
  });

  it('coexists with the Focus block page (data: loads end the attempt)', async () => {
    const g = setUp();
    const p = g.page();
    p.nav('did-start-navigation', 'http://youtube.com/');
    await flush();
    p.nav('did-start-navigation', 'https://youtube.com/');
    p.nav('did-start-navigation', 'data:text/html;charset=utf-8,focus-block'); // Focus replaced it
    await vi.advanceTimersByTimeAsync(HTTPS_TIMEOUT_MS + 10);
    expect(p.loads).toEqual(['https://youtube.com/']);
  });
});

describe('navigation guard: Safe Browsing', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    electron.appListeners.length = 0;
    electron.fetch.mockReset();
    process.env.GOOGLE_SAFE_BROWSING_KEY = 'AIza' + 'x'.repeat(35);
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.GOOGLE_SAFE_BROWSING_KEY;
  });

  const listed = (threatType: string) => ({ ok: true, status: 200, json: async () => ({ matches: [{ threatType, platformType: 'ANY_PLATFORM', threat: { url: 'x' } }] }) });

  it('checks pages while they load and blocks listed ones', async () => {
    electron.fetch.mockResolvedValue(listed('SOCIAL_ENGINEERING'));
    const g = setUp({ safeBrowsing: true });
    const p = g.page();
    p.commit('https://safe.example/');
    p.nav('did-start-navigation', 'https://phish.example/login');
    expect(p.loads).toEqual([]); // not held up
    p.commit('https://phish.example/login');
    await flush();
    await flush();
    expect(electron.fetch).toHaveBeenCalledTimes(1);
    const [url, init] = electron.fetch.mock.calls[0];
    expect(url).toMatch(/^https:\/\/safebrowsing\.googleapis\.com\/v4\/threatMatches:find\?key=AIza/);
    expect(JSON.parse(init.body).threatInfo.threatEntries[0]).toEqual({ url: 'https://phish.example/login' });
    const warning = p.lastLoad!;
    expect(readInterstitial(warning)).toMatchObject({ kind: 'sb', target: 'https://phish.example/login' });
    expect(decodeURIComponent(warning)).toContain('Deceptive site ahead');
    expect(g.call('sec:stats')).toMatchObject({ unsafeBlocked: 1 });

    // The dangerous page's history entry goes, so Back returns to safe.example.
    p.commit(warning);
    expect(p.entries).toEqual(['https://safe.example/', warning]);

    // Continue anyway (from the warning) allows exactly that address.
    expect(p.nav('will-navigate', 'https://phish.example/login', warning)).toBe(false);
    p.nav('did-start-navigation', 'https://phish.example/login', warning);
    await flush();
    expect(p.lastLoad).toBe(warning); // not blocked again
    expect(electron.fetch).toHaveBeenCalledTimes(1);

    // A cached listing blocks a link click before it is sent; the allowance lasts an hour.
    const q = g.page();
    expect(q.nav('will-navigate', 'https://phish.example/login')).toBe(false); // allowed (same address, any tab)
    await vi.advanceTimersByTimeAsync(61 * 60_000);
    electron.fetch.mockResolvedValue(listed('MALWARE'));
    q.nav('did-start-navigation', 'https://phish.example/login');
    await flush();
    await flush();
    expect(decodeURIComponent(q.lastLoad!)).toContain('Dangerous site');
  });

  it('ignores stale answers, fails open and skips local pages', async () => {
    let resolve!: (v: unknown) => void;
    electron.fetch.mockReturnValueOnce(new Promise((r) => (resolve = r))).mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({}) });
    const g = setUp({ safeBrowsing: true });
    const p = g.page();
    p.nav('did-start-navigation', 'https://bad.example/');
    p.nav('did-start-navigation', 'https://good.example/'); // moved on before the answer arrived
    resolve(listed('MALWARE'));
    await flush();
    await flush();
    expect(p.loads).toEqual([]);

    electron.fetch.mockReset();
    electron.fetch.mockRejectedValue(new Error('offline'));
    p.nav('did-start-navigation', 'https://other.example/');
    await flush();
    expect(p.loads).toEqual([]);
    expect(await g.call('sec:sbStatus')).toMatchObject({ enabled: true, configured: true, source: 'env' });
    expect(((await g.call('sec:sbStatus')) as { error?: string }).error).toMatch(/Couldn't reach/);

    electron.fetch.mockReset();
    p.nav('did-start-navigation', 'http://localhost:8080/');
    p.nav('did-start-navigation', 'https://10.0.0.2/');
    expect(electron.fetch).not.toHaveBeenCalled();
  });

  it('does nothing while switched off', async () => {
    const g = setUp({ safeBrowsing: false });
    const p = g.page();
    p.nav('did-start-navigation', 'https://phish.example/');
    await flush();
    expect(electron.fetch).not.toHaveBeenCalled();
    expect(await g.call('sec:sbStatus')).toMatchObject({ enabled: false, configured: true });
  });

  it('reads a saved key before the first check, and ignores pages left meanwhile', async () => {
    delete process.env.GOOGLE_SAFE_BROWSING_KEY;
    electron.fetch.mockResolvedValue(listed('MALWARE'));
    const g = setUp({ safeBrowsing: true });
    expect(await g.call('sec:sbSaveKey', 'AIza' + 's'.repeat(35))).toMatchObject({ status: { configured: true, source: 'saved' } });
    expect(g.kv.get<string>('sec.sbApiKey', '')).not.toContain('AIza'); // stored encrypted

    // A fresh guard (as after a restart): the key is decrypted asynchronously on first use.
    electron.appListeners.length = 0;
    const g2 = setUp({ safeBrowsing: true });
    g2.kv.set('sec.sbApiKey', g.kv.get('sec.sbApiKey', null));
    const p = g2.page();
    p.nav('did-start-navigation', 'https://left.example/'); // left before the key was read
    p.nav('did-start-navigation', 'https://bad.example/');
    await flush();
    await flush();
    expect(electron.fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(electron.fetch.mock.calls[0][1].body).threatInfo.threatEntries[0]).toEqual({ url: 'https://bad.example/' });
    expect(electron.fetch.mock.calls[0][0]).toContain('key=AIza' + 's'.repeat(35));
    expect(readInterstitial(p.lastLoad!)).toMatchObject({ kind: 'sb', target: 'https://bad.example/' });

    expect(await g2.call('sec:sbClearKey')).toMatchObject({ configured: false, source: null });
  });
});

describe('HTTPS exceptions cover the whole site', () => {
  it('matches subdomains of an excepted site, not look-alikes', async () => {
    const { hasHttpsException, exceptionSiteFor } = await import('../src/security/https-rules');
    expect(exceptionSiteFor('neverssl.com')).toBe('neverssl.com');
    expect(exceptionSiteFor('www.example.co.uk')).toBe('example.co.uk');
    expect(hasHttpsException('grandmajestic.neverssl.com', ['neverssl.com'])).toBe(true);
    expect(hasHttpsException('neverssl.com', ['neverssl.com'])).toBe(true);
    expect(hasHttpsException('notneverssl.com', ['neverssl.com'])).toBe(false);
    expect(hasHttpsException('neverssl.com.evil.io', ['neverssl.com'])).toBe(false);
  });
});
