import { describe, expect, it, vi } from 'vitest';
import { isThirdPartyRequest, ownerOf, registrableDomain, siteOf } from '../src/security/third-party';
import { createPrivacyHeaders, createPrivacyStats, removeHeader, shouldStripCookies, STATS_KEY, topLevelUrl } from '../src/security/privacy-headers';
import { clearBrowsingData, installClearOnExit, type QuitApp } from '../src/security/privacy-exit';
import { memoryDb } from './helpers';

describe('registrable domains', () => {
  it('folds subdomains into their site', () => {
    expect(registrableDomain('www.example.com')).toBe('example.com');
    expect(registrableDomain('a.b.c.example.com')).toBe('example.com');
    expect(registrableDomain('EXAMPLE.com.')).toBe('example.com');
  });

  it('knows multi-part and private public suffixes', () => {
    expect(registrableDomain('news.bbc.co.uk')).toBe('bbc.co.uk');
    expect(registrableDomain('shop.amazon.co.jp')).toBe('amazon.co.jp');
    expect(registrableDomain('alice.github.io')).toBe('alice.github.io');
    expect(registrableDomain('x.alice.github.io')).toBe('alice.github.io');
  });

  it('keeps IP addresses and single-label hosts as their own site', () => {
    expect(registrableDomain('192.168.1.10')).toBe('192.168.1.10');
    expect(registrableDomain('[::1]')).toBe('::1');
    expect(registrableDomain('localhost')).toBe('localhost');
    expect(siteOf('http://localhost:3000/x')).toBe('localhost');
    expect(siteOf('http://127.0.0.1:8080/')).toBe('127.0.0.1');
  });

  it('only gives web URLs a site', () => {
    expect(siteOf('wss://chat.example.com/socket')).toBe('example.com');
    expect(siteOf('about:blank')).toBeNull();
    expect(siteOf('file:///Users/me/page.html')).toBeNull();
    expect(siteOf('not a url')).toBeNull();
    expect(siteOf('')).toBeNull();
  });
});

describe('third-party requests', () => {
  const tp = isThirdPartyRequest;
  it('compares registrable domains, not hosts', () => {
    expect(tp('https://cdn.example.com/a.js', 'https://www.example.com/')).toBe(false);
    expect(tp('https://tracker.net/p.gif', 'https://www.example.com/')).toBe(true);
    expect(tp('https://other.co.uk/', 'https://bbc.co.uk/')).toBe(true);
    expect(tp('https://bob.github.io/x', 'https://alice.github.io/')).toBe(true);
    expect(tp('https://alice.github.io/x', 'https://alice.github.io/page')).toBe(false);
  });

  it('treats different IPs and ports of localhost sensibly', () => {
    expect(tp('http://localhost:5000/api', 'http://localhost:3000/')).toBe(false);
    expect(tp('http://10.0.0.2/', 'http://10.0.0.1/')).toBe(true);
    expect(tp('https://tracker.net/', 'http://localhost:3000/')).toBe(true);
  });

  it("doesn't decide when there is no web page on top", () => {
    expect(tp('https://tracker.net/', 'about:blank')).toBe(false);
    expect(tp('https://tracker.net/', null)).toBe(false);
    expect(tp('https://tracker.net/', '')).toBe(false);
  });

  it('lets same-owner sign-in domains share cookies with each other only', () => {
    expect(ownerOf('accounts.google.com')).toBe('Google');
    expect(ownerOf('www.google.co.uk')).toBe('Google');
    expect(ownerOf('lh3.googleusercontent.com')).toBe('Google');
    expect(ownerOf('login.microsoftonline.com')).toBe('Microsoft');
    expect(ownerOf('contoso.sharepoint.com')).toBe('Microsoft');
    expect(ownerOf('www.icloud.com')).toBe('Apple');
    expect(ownerOf('doubleclick.net')).toBeNull();
    expect(ownerOf('google.example.com')).toBeNull();
    expect(ownerOf('8.8.8.8')).toBeNull();

    expect(tp('https://accounts.google.com/', 'https://www.youtube.com/watch')).toBe(false);
    expect(tp('https://mail.google.com/', 'https://www.google.de/')).toBe(false);
    expect(tp('https://login.live.com/', 'https://outlook.office.com/')).toBe(false);
    expect(tp('https://www.icloud.com/', 'https://appleid.apple.com/')).toBe(false);
    // Group members embedded elsewhere, or other owners' domains, stay third-party.
    expect(tp('https://www.youtube.com/embed/x', 'https://news.example.com/')).toBe(true);
    expect(tp('https://ad.doubleclick.net/', 'https://www.youtube.com/')).toBe(true);
    expect(tp('https://login.live.com/', 'https://www.google.com/')).toBe(true);
  });
});

const req = (url: string, top: string | null, resourceType: 'mainFrame' | 'subFrame' | 'script' | 'image' | 'xhr' = 'script') => ({
  url,
  resourceType,
  webContents: top === null ? undefined : { getURL: () => top },
});

describe('header transforms', () => {
  const setup = (s: { blockThirdPartyCookies: boolean; globalPrivacyControl: boolean }) => {
    const blocked = vi.fn();
    return { transform: createPrivacyHeaders({ settings: () => s, onCookiesBlocked: blocked }), blocked, s };
  };

  it('strips the Cookie header only from third-party requests', () => {
    const { transform, blocked } = setup({ blockThirdPartyCookies: true, globalPrivacyControl: false });
    const third = { Cookie: 'id=1', Accept: '*/*' };
    transform(req('https://tracker.net/p.gif', 'https://news.example.com/', 'image'), third);
    expect(third).toEqual({ Accept: '*/*' });

    const first = { Cookie: 'id=1' };
    transform(req('https://api.example.com/x', 'https://www.example.com/', 'xhr'), first);
    expect(first).toEqual({ Cookie: 'id=1' });

    // Navigating to a site is always first-party, even though the old page is still "on top".
    const nav = { Cookie: 'sid=2' };
    transform(req('https://tracker.net/', 'https://news.example.com/', 'mainFrame'), nav);
    expect(nav).toEqual({ Cookie: 'sid=2' });

    // An iframe navigation is judged against the top-level page.
    const frame = { cookie: 'x=1' };
    transform(req('https://ads.net/frame', 'https://news.example.com/', 'subFrame'), frame);
    expect(frame).toEqual({});

    expect(blocked).toHaveBeenCalledTimes(2);
  });

  it("does nothing to cookies when the setting is off, or when there's no cookie", () => {
    const { transform, blocked, s } = setup({ blockThirdPartyCookies: false, globalPrivacyControl: false });
    const h = { Cookie: 'id=1' };
    transform(req('https://tracker.net/', 'https://news.example.com/'), h);
    expect(h).toEqual({ Cookie: 'id=1' });
    s.blockThirdPartyCookies = true; // read live
    const none: Record<string, string> = {};
    transform(req('https://tracker.net/', 'https://news.example.com/'), none);
    expect(blocked).not.toHaveBeenCalled();
    transform(req('https://tracker.net/', 'https://news.example.com/'), h);
    expect(h).toEqual({});
    expect(blocked).toHaveBeenCalledTimes(1);
  });

  it('keeps cookies when the top-level page is unknown (e.g. service workers)', () => {
    const { transform } = setup({ blockThirdPartyCookies: true, globalPrivacyControl: false });
    const h = { Cookie: 'id=1' };
    transform(req('https://tracker.net/', null), h);
    expect(h).toEqual({ Cookie: 'id=1' });
  });

  it('adds Sec-GPC: 1 when Global Privacy Control is on, and removes it when off', () => {
    const { transform, s } = setup({ blockThirdPartyCookies: false, globalPrivacyControl: true });
    const on: Record<string, string> = { 'sec-gpc': '0' };
    transform(req('https://example.com/', 'https://example.com/', 'mainFrame'), on);
    expect(on).toEqual({ 'Sec-GPC': '1' });
    s.globalPrivacyControl = false;
    const off: Record<string, string> = { 'Sec-GPC': '1', Accept: 'text/html' };
    transform(req('https://example.com/', 'https://example.com/', 'mainFrame'), off);
    expect(off).toEqual({ Accept: 'text/html' });
  });

  it('prefers the top frame URL and survives destroyed frames', () => {
    expect(topLevelUrl({ url: 'https://a.net/', resourceType: 'script', frame: { top: { url: 'https://top.com/' } }, webContents: { getURL: () => 'https://other.com/' } })).toBe('https://top.com/');
    const destroyed = {
      url: 'https://a.net/',
      resourceType: 'script' as const,
      get frame(): never {
        throw new Error('Render frame was disposed');
      },
      webContents: { getURL: () => 'https://wc.com/' },
    };
    expect(topLevelUrl(destroyed)).toBe('https://wc.com/');
    expect(shouldStripCookies({ url: 'https://a.net/', resourceType: 'script', frame: null })).toBe(false);
    const h = { COOKIE: 'a', cookie: 'b', Other: 'c' };
    expect(removeHeader(h, 'Cookie')).toBe(true);
    expect(h).toEqual({ Other: 'c' });
  });
});

describe('privacy stats', () => {
  it('counts per day and persists the count', () => {
    vi.useFakeTimers();
    try {
      const { kv } = memoryDb();
      let day = new Date(2026, 10, 28, 12);
      const stats = createPrivacyStats(kv, () => day);
      stats.cookieBlocked();
      stats.cookieBlocked();
      expect(stats.today()).toEqual({ thirdPartyCookiesBlocked: 2 });
      expect(kv.get(STATS_KEY, null)).toBeNull(); // batched
      vi.advanceTimersByTime(6000);
      expect(kv.get(STATS_KEY, null)).toEqual({ day: '2026-11-28', thirdPartyCookiesBlocked: 2 });
      expect(createPrivacyStats(kv, () => day).today()).toEqual({ thirdPartyCookiesBlocked: 2 });
      day = new Date(2026, 10, 29, 9);
      expect(stats.today()).toEqual({ thirdPartyCookiesBlocked: 0 });
      expect(createPrivacyStats(kv, () => day).today()).toEqual({ thirdPartyCookiesBlocked: 0 });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('clear on exit', () => {
  function fakeApp() {
    const listeners: ((e: { preventDefault(): void }) => void)[] = [];
    const app = {
      quits: 0,
      prevented: 0,
      on: (_event: 'before-quit', l: (e: { preventDefault(): void }) => void) => listeners.push(l),
      // Like Electron: quit() emits before-quit; it only goes through when nobody prevents it.
      quit() {
        let prevented = false;
        for (const l of listeners) l({ preventDefault: () => (prevented = true) });
        if (prevented) app.prevented++;
        else app.quits++;
      },
    };
    return app satisfies QuitApp;
  }
  const fakeSession = () => ({ storage: 0, cache: 0, auth: 0, clearStorageData: async function () { this.storage++; }, clearCache: async function () { this.cache++; }, clearAuthCache: async function () { this.auth++; } });

  it('lets Jape quit right away when the setting is off', () => {
    const app = fakeApp();
    const clear = vi.fn(async () => {});
    installClearOnExit({ app, enabled: () => false, clear });
    app.quit();
    expect(app.quits).toBe(1);
    expect(clear).not.toHaveBeenCalled();
  });

  it('holds the first quit, clears everything once, then quits', async () => {
    const app = fakeApp();
    const history = { clear: vi.fn() };
    const siteTime = { clear: vi.fn() };
    const a = fakeSession();
    const b = fakeSession();
    let finish!: () => void;
    const gate = new Promise<void>((r) => (finish = r));
    installClearOnExit({
      app,
      enabled: () => true,
      clear: async () => {
        await gate;
        return clearBrowsingData({ history, siteTime, sessions: () => [a, b, a] });
      },
    });
    app.quit();
    app.quit(); // Cmd+Q pressed again while clearing
    expect(app.prevented).toBe(2);
    expect(app.quits).toBe(0);
    finish();
    await vi.waitFor(() => expect(app.quits).toBe(1));
    expect(history.clear).toHaveBeenCalledTimes(1);
    expect(siteTime.clear).toHaveBeenCalledTimes(1);
    expect([a.storage, a.cache, a.auth, b.storage, b.cache]).toEqual([1, 1, 1, 1, 1]);
    expect(app.prevented).toBe(2);
  });

  it('still quits when clearing fails or hangs', async () => {
    const failing = fakeApp();
    installClearOnExit({ app: failing, enabled: () => true, clear: async () => Promise.reject(new Error('disk')) });
    failing.quit();
    await vi.waitFor(() => expect(failing.quits).toBe(1));

    const hanging = fakeApp();
    installClearOnExit({ app: hanging, enabled: () => true, clear: () => new Promise(() => {}), timeoutMs: 20 });
    hanging.quit();
    await vi.waitFor(() => expect(hanging.quits).toBe(1));
  });

  it('keeps clearing the rest when one part fails', async () => {
    const history = { clear: vi.fn(() => { throw new Error('locked'); }) };
    const siteTime = { clear: vi.fn() };
    const bad = { clearStorageData: () => Promise.reject(new Error('x')), clearCache: async () => {} };
    const good = fakeSession();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { failed } = await clearBrowsingData({ history, siteTime, sessions: () => [bad, good] });
    errors.mockRestore();
    expect(failed).toBe(2);
    expect(siteTime.clear).toHaveBeenCalled();
    expect(good.storage).toBe(1);
  });
});
