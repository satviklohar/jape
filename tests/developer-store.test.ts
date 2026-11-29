import { describe, expect, it } from 'vitest';
import { createDeveloperStore, KEYS, seal, unseal, type Cipher } from '../src/developer/developer-store';
import { emptyDraft, normalizeSiteUrl, sanitizeCollections, sanitizeDraft, sanitizeEnvironments, sanitizeHistory, sanitizeSites } from '../src/developer/model';
import { memoryDb } from './helpers';

// Reversible stand-in for safeStorage: base64 of the reversed text.
// Asynchronous like Electron's safeStorage; `rotate` asks for re-encryption, `delays` reorders encryptions.
const fakeCipher = (available = true): Cipher & { on: boolean; rotate: boolean; encryptions: number; delays: number[] } => {
  const c = {
    on: available,
    rotate: false,
    encryptions: 0,
    delays: [] as number[],
    available: async () => c.on,
    encrypt: async (plain: string) => {
      c.encryptions++;
      const ms = c.delays.shift();
      if (ms) await new Promise((r) => setTimeout(r, ms));
      return Buffer.from([...plain].reverse().join('')).toString('base64');
    },
    decrypt: async (b64: string) => ({ text: [...Buffer.from(b64, 'base64').toString()].reverse().join(''), reEncrypt: c.rotate }),
  };
  return c;
};

describe('stored shape validation', () => {
  it('cleans drafts: unknown methods, types and junk fall back to defaults', () => {
    const d = sanitizeDraft({ method: 'post', url: 42, params: [{ key: 'a', value: 'b', enabled: false }, 'junk', null], auth: { type: 'evil', token: 't' }, bodyType: 'xml', extra: 1 });
    expect(d.method).toBe('POST');
    expect(d.url).toBe('42');
    expect(d.params).toHaveLength(1);
    expect(d.params[0]).toMatchObject({ key: 'a', value: 'b', enabled: false });
    expect(d.params[0].id).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(d.auth.type).toBe('none');
    expect(d.bodyType).toBe('none');
    expect(sanitizeDraft('nope')).toEqual(emptyDraft());
  });

  it('keeps ids unique and valid in collections', () => {
    const c = sanitizeCollections([
      { id: 'same', name: ' My API ', requests: [{ id: 'r', name: '', request: {} }, { id: 'r', name: 'two' }] },
      { id: 'same', name: '' },
      { id: '<script>', name: 'x' },
      7,
    ]);
    expect(c).toHaveLength(3);
    expect(c[0].name).toBe('My API');
    expect(c[0].requests.map((r) => r.name)).toEqual(['Untitled request', 'two']);
    expect(new Set(c[0].requests.map((r) => r.id)).size).toBe(2);
    expect(new Set(c.map((x) => x.id)).size).toBe(3);
    expect(c[1].name).toBe('Untitled collection');
    expect(c[2].id).not.toBe('<script>');
  });

  it('drops an active environment id that does not exist', () => {
    expect(sanitizeEnvironments({ environments: [{ id: 'e1', name: 'Dev', variables: [{ key: 'k', value: 'v' }] }], activeId: 'e1' }).activeId).toBe('e1');
    expect(sanitizeEnvironments({ environments: [], activeId: 'e1' }).activeId).toBeNull();
    expect(sanitizeEnvironments(null)).toEqual({ environments: [], activeId: null });
  });

  it('caps history at 50 and validates entries', () => {
    const many = Array.from({ length: 80 }, (_, i) => ({ id: `h${i}`, at: i + 1, request: { url: `http://x/${i}` }, status: 200, elapsedMs: 12.4 }));
    const h = sanitizeHistory(many);
    expect(h).toHaveLength(50);
    expect(h[0]).toMatchObject({ id: 'h0', status: 200, elapsedMs: 12, error: null });
    expect(sanitizeHistory([{ status: 99999, elapsedMs: -1 }])[0]).toMatchObject({ status: null, elapsedMs: null });
    expect(sanitizeHistory([{ request: { method: 'POST', body: 'x'.repeat(300 * 1024) } }])[0].request.body).toBe('');
  });

  it('only keeps local sites with http(s) URLs', () => {
    expect(normalizeSiteUrl('localhost:3000')).toBe('http://localhost:3000/');
    expect(normalizeSiteUrl('https://app.test:8443/x')).toBe('https://app.test:8443/x');
    expect(normalizeSiteUrl('file:///etc')).toBeNull();
    expect(sanitizeSites([{ name: 'App', url: 'localhost:5173' }, { name: 'Bad', url: 'javascript:alert(1)' }, { url: '127.0.0.1:8000' }])).toEqual([
      { id: expect.any(String), name: 'App', url: 'http://localhost:5173/' },
      { id: expect.any(String), name: 'http://127.0.0.1:8000/', url: 'http://127.0.0.1:8000/' },
    ]);
  });
});

describe('sealing secrets', () => {
  it('encrypts when available and falls back to plain otherwise', async () => {
    const on = fakeCipher(true);
    const sealed = await seal({ token: 'abc' }, on);
    expect(sealed.enc).toBe('safeStorage');
    expect(JSON.stringify(sealed)).not.toContain('abc');
    expect(await unseal(sealed, on)).toEqual({ ok: true, value: { token: 'abc' } });

    const off = fakeCipher(false);
    expect(await seal([1], off)).toEqual({ v: 1, enc: 'plain', data: [1] });
    expect((await unseal(sealed, off)).ok).toBe(false);
    expect(await unseal([1, 2], off)).toEqual({ ok: true, value: [1, 2] }); // pre-sealing data
  });

  it('round-trips state through the kv store encrypted', async () => {
    const { kv } = memoryDb();
    const cipher = fakeCipher(true);
    const store = createDeveloperStore(kv, cipher);
    await store.saveEnvironments({ environments: [{ id: 'e1', name: 'Prod', variables: [{ key: 'token', value: 'top-secret' }] }], activeId: 'e1' });
    await store.saveCollections([{ id: 'c1', name: 'API', requests: [{ id: 'r1', name: 'Me', request: { url: 'http://x', auth: { type: 'bearer', token: 'bearer-secret' } } }] }]);
    await store.addHistory({ request: { url: 'http://x' }, status: 201, elapsedMs: 5 });
    await store.saveSites([{ name: 'Web', url: 'localhost:3000' }]);

    const raw = JSON.stringify([kv.get(KEYS.environments, null), kv.get(KEYS.collections, null)]);
    expect(raw).not.toContain('top-secret');
    expect(raw).not.toContain('bearer-secret');

    const state = await createDeveloperStore(kv, cipher).state();
    expect(state.encryption).toBe(true);
    expect(state.environments.activeId).toBe('e1');
    expect(state.environments.environments[0].variables[0].value).toBe('top-secret');
    expect(state.collections[0].requests[0].request.auth.token).toBe('bearer-secret');
    expect(state.history[0].status).toBe(201);
    expect(state.sites[0].url).toBe('http://localhost:3000/');
    expect(state.warnings).toEqual([]);
  });

  it('keeps newest history first, limited to 50, and clears it', async () => {
    const { kv } = memoryDb();
    const store = createDeveloperStore(kv, fakeCipher(false));
    for (let i = 0; i < 55; i++) await store.addHistory({ at: i + 1, request: { url: `http://x/${i}` } });
    const h = (await store.state()).history;
    expect(h).toHaveLength(50);
    expect(h[0].request.url).toBe('http://x/54');
    expect((await store.state()).encryption).toBe(false);
    expect(await store.clearHistory()).toEqual([]);
    expect((await store.state()).history).toEqual([]);
  });

  it('backs up data it cannot decrypt instead of losing it', async () => {
    const { kv } = memoryDb();
    const cipher = fakeCipher(true);
    await createDeveloperStore(kv, cipher).saveEnvironments({ environments: [{ name: 'A' }] });
    const encrypted = kv.get(KEYS.environments, null);
    cipher.on = false;
    const store = createDeveloperStore(kv, cipher);
    const state = await store.state();
    expect(state.environments.environments).toEqual([]);
    expect(state.warnings[0]).toMatch(/environments couldn't be loaded/);
    expect(kv.get(`${KEYS.environments}.unreadable`, null)).toEqual(encrypted);
  });

  it('queues overlapping saves: the newest wins and no history entry is lost', async () => {
    const { kv } = memoryDb();
    const cipher = fakeCipher(true);
    const store = createDeveloperStore(kv, cipher);
    cipher.delays = [30, 0];
    await Promise.all([store.saveCollections([{ id: 'c1', name: 'Old' }]), store.saveCollections([{ id: 'c1', name: 'New' }])]);
    expect((await store.state()).collections[0].name).toBe('New');

    cipher.delays = [30, 0, 10];
    await Promise.all([1, 2, 3].map((i) => store.addHistory({ at: i, request: { url: `http://x/${i}` } })));
    expect((await store.state()).history.map((h) => h.request.url)).toEqual(['http://x/3', 'http://x/2', 'http://x/1']);
  });

  it('re-encrypts a value when the Keychain asks for it, keeping it encrypted', async () => {
    const { kv } = memoryDb();
    const cipher = fakeCipher(true);
    await createDeveloperStore(kv, cipher).saveEnvironments({ environments: [{ id: 'e1', name: 'A', variables: [{ key: 'k', value: 'secret-v' }] }] });
    const before = cipher.encryptions;
    cipher.rotate = true;
    const state = await createDeveloperStore(kv, cipher).state();
    expect(state.environments.environments[0].variables[0].value).toBe('secret-v');
    await new Promise((r) => setTimeout(r, 0));
    expect(cipher.encryptions).toBe(before + 1);
    const sealed = kv.get<{ enc: string }>(KEYS.environments, { enc: '' });
    expect(sealed.enc).toBe('safeStorage');
    expect(JSON.stringify(sealed)).not.toContain('secret-v');
    cipher.rotate = false;
    expect((await createDeveloperStore(kv, cipher).state()).environments.environments[0].name).toBe('A');
  });
});
