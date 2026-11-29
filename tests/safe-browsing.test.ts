import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const storage = vi.hoisted(() => ({ available: true, failDecrypt: false, rotate: false }));
vi.mock('electron', () => ({
  safeStorage: {
    isAsyncEncryptionAvailable: async () => storage.available,
    encryptStringAsync: async (s: string) => Buffer.from(`enc${storage.rotate ? '2' : ''}:${s}`),
    decryptStringAsync: async (b: Buffer) => {
      if (storage.failDecrypt) throw new Error('keychain changed');
      const raw = b.toString();
      return { result: raw.replace(/^enc2?:/, ''), shouldReEncrypt: storage.rotate && raw.startsWith('enc:') };
    },
  },
}));

import {
  buildLookupBody,
  cacheKey,
  createSafeBrowsingClient,
  describeApiError,
  lookupExpressions,
  parseLookupResponse,
  shouldCheck,
  CACHE_MS,
  LOOKUP_ENDPOINT,
  THREAT_TYPES,
  type FetchLike,
} from '../src/security/safe-browsing';
import { buildSafeBrowsingInterstitial } from '../src/security/safe-browsing-page';
import { readInterstitial, interstitialUrl } from '../src/security/https-interstitial';
import { createSbKeyStore, looksLikeGoogleApiKey, SB_KEY_KV } from '../src/security/safe-browsing-key';
import { resetSecretsForTests } from '../src/security/secrets';
import { memoryDb } from './helpers';

const KEY = 'AIzaSyA-1234567890abcdefghijklmnopqrstu';

describe('Safe Browsing URLs', () => {
  it('builds the host-suffix / path-prefix expressions from the spec example', () => {
    expect(lookupExpressions('http://a.b.c/1/2.html?param=1')).toEqual([
      'a.b.c/1/2.html?param=1',
      'a.b.c/1/2.html',
      'a.b.c/',
      'a.b.c/1/',
      'b.c/1/2.html?param=1',
      'b.c/1/2.html',
      'b.c/',
      'b.c/1/',
    ]);
  });

  it('limits hosts to five components, paths to four prefixes, and keeps IPs whole', () => {
    const many = lookupExpressions('http://a.b.c.d.e.f.g/1.html');
    expect([...new Set(many.map((e) => e.split('/')[0]))]).toEqual(['a.b.c.d.e.f.g', 'c.d.e.f.g', 'd.e.f.g', 'e.f.g', 'f.g']);
    expect(lookupExpressions('http://1.2.3.4/1/')).toEqual(['1.2.3.4/1/', '1.2.3.4/']);
    const deep = lookupExpressions('https://x.com/a/b/c/d/e/f.html');
    expect(deep).toEqual(['x.com/a/b/c/d/e/f.html', 'x.com/', 'x.com/a/', 'x.com/a/b/', 'x.com/a/b/c/']);
  });

  it('caches by host, path and query (any scheme, no fragment)', () => {
    expect(cacheKey('https://Example.com/a?b=1#frag')).toBe('example.com/a?b=1');
    expect(cacheKey('http://example.com/a?b=1')).toBe('example.com/a?b=1');
    expect(cacheKey('http://example.com:8080//a')).toBe('example.com:8080/a');
    expect(cacheKey('data:text/html,x')).toBeNull();
  });

  it('skips local and private addresses', () => {
    expect(shouldCheck('https://example.com/')).toBe(true);
    for (const u of ['http://localhost/', 'http://127.0.0.1:3000/', 'https://192.168.1.1/', 'http://[::1]/', 'http://printer.local/', 'about:blank', 'file:///etc/hosts']) {
      expect(shouldCheck(u), u).toBe(false);
    }
  });
});

describe('Lookup API messages', () => {
  it('asks for all four threat types on any platform', () => {
    const body = buildLookupBody('https://evil.example/login#x', '1.2.3') as any;
    expect(body.client).toEqual({ clientId: 'jape-browser', clientVersion: '1.2.3' });
    expect(body.threatInfo.threatTypes).toEqual(['MALWARE', 'SOCIAL_ENGINEERING', 'UNWANTED_SOFTWARE', 'POTENTIALLY_HARMFUL_APPLICATION']);
    expect(body.threatInfo.platformTypes).toEqual(['ANY_PLATFORM']);
    expect(body.threatInfo.threatEntryTypes).toEqual(['URL']);
    const urls = body.threatInfo.threatEntries.map((e: { url: string }) => e.url);
    expect(urls[0]).toBe('https://evil.example/login'); // the page itself first, fragment dropped
    expect(urls).toContain('https://evil.example/');
    expect(new Set(urls).size).toBe(urls.length);
  });

  it('reads matches, picking the most severe and the cache duration', () => {
    expect(parseLookupResponse({})).toEqual({ threat: null, cacheMs: CACHE_MS });
    expect(parseLookupResponse(null).threat).toBeNull();
    expect(parseLookupResponse({ matches: 'nope' }).threat).toBeNull();
    const r = parseLookupResponse({
      matches: [
        { threatType: 'UNWANTED_SOFTWARE', cacheDuration: '300s' },
        { threatType: 'SOCIAL_ENGINEERING', cacheDuration: '600s' },
        { threatType: 'SOMETHING_NEW' },
      ],
    });
    expect(r).toEqual({ threat: 'SOCIAL_ENGINEERING', cacheMs: 300_000 });
    expect(parseLookupResponse({ matches: [{ threatType: 'MALWARE' }, { threatType: 'SOCIAL_ENGINEERING' }] }).threat).toBe('MALWARE');
    expect(parseLookupResponse({ matches: [{ threatType: 'MALWARE', cacheDuration: '1s' }] }).cacheMs).toBe(60_000);
  });

  it('explains API errors without the key', () => {
    expect(describeApiError(400, { error: { message: 'API key not valid. Please pass a valid API key.' } })).toMatch(/rejected the API key/);
    expect(describeApiError(403, {})).toMatch(/Enable "Safe Browsing API"/);
    expect(describeApiError(429, {})).toMatch(/quota/);
    expect(describeApiError(503, null)).toMatch(/unavailable/);
  });
});

describe('Safe Browsing client', () => {
  let now = 1_000_000;
  const ok = (json: unknown) => ({ ok: true, status: 200, json: async () => json });
  const make = (fetch: FetchLike, key: string | null = KEY) => createSafeBrowsingClient({ fetch, getKey: () => key, now: () => now, timeoutMs: 50 });

  beforeEach(() => {
    now = 1_000_000;
  });

  it('posts to the Lookup endpoint with the key, and caches both answers', async () => {
    const fetch = vi.fn(async (url: string) => ok(url.includes('x') ? {} : {}));
    fetch.mockResolvedValueOnce(ok({ matches: [{ threatType: 'MALWARE' }] })).mockResolvedValueOnce(ok({}));
    const sb = make(fetch as unknown as FetchLike);
    expect(await sb.check('https://bad.example/')).toBe('MALWARE');
    expect(await sb.check('https://good.example/')).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(2);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, { method: string; headers: Record<string, string>; body: string }];
    expect(url).toBe(`${LOOKUP_ENDPOINT}?key=${KEY}`);
    expect(init.method).toBe('POST');
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(init.body).threatInfo.threatTypes).toEqual([...THREAT_TYPES]);

    // Served from the cache (also for the other scheme), until it expires.
    expect(await sb.check('http://bad.example/')).toBe('MALWARE');
    expect(sb.cached('https://good.example/')).toBeNull();
    expect(sb.cached('https://unknown.example/')).toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(2);
    now += CACHE_MS + 1;
    expect(sb.cached('https://good.example/')).toBeUndefined();
    fetch.mockResolvedValueOnce(ok({}));
    expect(await sb.check('https://bad.example/')).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('shares one request between simultaneous checks of the same page', async () => {
    const fetch = vi.fn(async () => ok({}));
    const sb = make(fetch as unknown as FetchLike);
    await Promise.all([sb.check('https://a.example/'), sb.check('https://a.example/'), sb.check('https://a.example/#x')]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('fails open: network errors, timeouts and API errors never report a threat', async () => {
    const offline = make((async () => {
      throw new Error('net::ERR_INTERNET_DISCONNECTED');
    }) as FetchLike);
    expect(await offline.check('https://a.example/')).toBeNull();
    expect(offline.lastError()).toMatch(/Couldn't reach/);

    const hanging = make(((_u: string, init: { signal: AbortSignal }) =>
      new Promise((_r, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted'))))) as FetchLike);
    expect(await hanging.check('https://a.example/')).toBeNull();
    expect(hanging.lastError()).toMatch(/didn't answer/);
    expect(hanging.cached('https://a.example/')).toBeUndefined(); // not cached as safe

    const fetch = vi.fn(async () => ({ ok: false, status: 400, json: async () => ({ error: { message: 'API key not valid. Please pass a valid API key.' } }) }));
    const bad = make(fetch as unknown as FetchLike);
    expect(await bad.check('https://a.example/')).toBeNull();
    expect(bad.lastError()).toMatch(/rejected the API key/);
    expect(bad.lastError()).not.toContain(KEY);
    // Backs off instead of asking again on every page; a success clears the error.
    expect(await bad.check('https://b.example/')).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
    now += 61_000;
    fetch.mockResolvedValueOnce(ok({}) as never);
    expect(await bad.check('https://b.example/')).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(bad.lastError()).toBeNull();
  });

  it('does nothing without a key or for local pages', async () => {
    const fetch = vi.fn(async () => ok({}));
    expect(await make(fetch as unknown as FetchLike, null).check('https://a.example/')).toBeNull();
    expect(await make(fetch as unknown as FetchLike).check('http://localhost:3000/')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reset() forgets cached verdicts', async () => {
    const fetch = vi.fn(async () => ok({ matches: [{ threatType: 'MALWARE' }] }));
    const sb = make(fetch as unknown as FetchLike);
    await sb.check('https://a.example/');
    sb.reset();
    expect(sb.cached('https://a.example/')).toBeUndefined();
  });
});

describe('Safe Browsing warning page', () => {
  it('names the threat, escapes the address and links to continue', () => {
    const url = 'https://evil.example/"><script>alert(1)</script>';
    const html = buildSafeBrowsingInterstitial({ nonce: 'n', url, host: 'evil.example', threat: 'SOCIAL_ENGINEERING' });
    expect(html).toContain('Deceptive site ahead');
    expect(html).toContain('Continue anyway (dangerous)');
    expect(html).toContain('Advisory provided by Google');
    expect(html).toContain('Back button');
    expect(html).not.toContain('<script>');
    expect(html).toContain(`default-src 'none'`);
    expect(readInterstitial(interstitialUrl(html))).toEqual({ kind: 'sb', nonce: 'n', target: url, host: 'evil.example' });
    expect(buildSafeBrowsingInterstitial({ nonce: 'n', url: 'https://m.example/', host: 'm.example', threat: 'MALWARE' })).toContain('Dangerous site');
    expect(buildSafeBrowsingInterstitial({ nonce: 'n', url: 'https://m.example/', host: 'm.example', threat: 'UNWANTED_SOFTWARE' })).toContain('harmful programs');
    expect(buildSafeBrowsingInterstitial({ nonce: 'n', url: 'https://m.example/', host: 'm.example', threat: 'POTENTIALLY_HARMFUL_APPLICATION' })).toContain('harmful apps');
  });
});

describe('Safe Browsing API key storage', () => {
  beforeEach(() => {
    storage.available = true;
    storage.failDecrypt = false;
    storage.rotate = false;
    resetSecretsForTests();
    delete process.env.GOOGLE_SAFE_BROWSING_KEY;
  });
  afterEach(() => {
    delete process.env.GOOGLE_SAFE_BROWSING_KEY;
  });

  it('recognises Google API keys', () => {
    expect(looksLikeGoogleApiKey(KEY)).toBe(true);
    for (const bad of ['', 'AIza', 'sk-ant-1234567890abcdefghijklmnop', `${KEY}x`, KEY.replace('A', 'B'), 'AIza' + ' '.repeat(35)]) expect(looksLikeGoogleApiKey(bad), bad).toBe(false);
  });

  it('saves keys encrypted, and only real-looking ones', async () => {
    const { kv } = memoryDb();
    const keys = createSbKeyStore(kv);
    expect(keys.source()).toBeNull();
    expect((await keys.save('nope')).error).toMatch(/Google API key/);
    expect(await keys.save(`  ${KEY}  `)).toEqual({});
    expect(kv.get<string>(SB_KEY_KV, '')).not.toContain(KEY); // stored encrypted (base64 of the ciphertext)
    expect(keys.source()).toBe('saved');
    expect(await keys.get()).toBe(KEY);
    await keys.clear();
    expect(await keys.get()).toBeNull();
    expect(keys.source()).toBeNull();
  });

  it('refuses to store a key without secure storage, and survives a changed keychain', async () => {
    const { kv } = memoryDb();
    const keys = createSbKeyStore(kv);
    storage.available = false;
    expect((await keys.save(KEY)).error).toMatch(/Secure storage isn't available/);
    expect(kv.get(SB_KEY_KV, null)).toBeNull();
    storage.available = true;
    await keys.save(KEY);
    storage.failDecrypt = true;
    expect(await keys.get()).toBeNull();
  });

  it('reads keys saved by the old synchronous API and re-encrypts them when asked', async () => {
    const { kv } = memoryDb();
    kv.set(SB_KEY_KV, Buffer.from(`enc:${KEY}`).toString('base64')); // as encryptString wrote it
    const keys = createSbKeyStore(kv);
    expect(await keys.get()).toBe(KEY);
    storage.rotate = true;
    expect(await keys.get()).toBe(KEY);
    await keys.clear(); // queued after the re-encryption
    expect(kv.get(SB_KEY_KV, null)).toBeNull();
    await keys.save(KEY);
    kv.set(SB_KEY_KV, Buffer.from(`enc:${KEY}`).toString('base64'));
    await keys.get();
    await keys.save(KEY); // waits for the re-encryption
    expect(Buffer.from(kv.get<string>(SB_KEY_KV, ''), 'base64').toString()).toBe(`enc2:${KEY}`);
  });

  it('keeps saves and clears in order', async () => {
    const { kv } = memoryDb();
    const keys = createSbKeyStore(kv);
    const saving = keys.save(KEY);
    const clearing = keys.clear();
    await Promise.all([saving, clearing]);
    expect(kv.get(SB_KEY_KV, null)).toBeNull();
  });

  it('prefers the environment variable', async () => {
    const { kv } = memoryDb();
    const keys = createSbKeyStore(kv);
    await keys.save(KEY);
    process.env.GOOGLE_SAFE_BROWSING_KEY = 'AIza' + 'e'.repeat(35);
    expect(keys.source()).toBe('env');
    expect(keys.fromEnv()).toBe('AIza' + 'e'.repeat(35));
    expect(await keys.get()).toBe('AIza' + 'e'.repeat(35));
  });
});
