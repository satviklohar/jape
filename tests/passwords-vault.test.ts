import { describe, expect, it } from 'vitest';
import { BACKUP_KEY, createVault, NO_ENCRYPTION, sanitizeVault, VAULT_KEY, type Cipher } from '../src/passwords/vault';
import { memoryDb } from './helpers';

// Reversible stand-in for safeStorage that also proves the stored data isn't plain text.
// Asynchronous like Electron's safeStorage; `rotate` asks for re-encryption, `delays` reorders encryptions.
const fakeCipher = (available = true) => {
  const c = {
    on: available,
    failDecrypt: false,
    rotate: false,
    encryptions: 0,
    delays: [] as number[],
    available: async () => c.on,
    encrypt: async (plain: string) => {
      c.encryptions++;
      const ms = c.delays.shift();
      if (ms) await new Promise((r) => setTimeout(r, ms));
      return 'ENC:' + Buffer.from([...plain].reverse().join('')).toString('base64');
    },
    decrypt: async (b64: string) => {
      if (c.failDecrypt || !b64.startsWith('ENC:')) throw new Error('bad');
      return { text: [...Buffer.from(b64.slice(4), 'base64').toString()].reverse().join(''), reEncrypt: c.rotate };
    },
  };
  return c satisfies Cipher;
};

function setup(available = true) {
  const { kv } = memoryDb();
  const cipher = fakeCipher(available);
  let t = 1000;
  const vault = createVault(kv, cipher, { now: () => t });
  return { kv, cipher, vault, tick: (ms = 1) => (t += ms) };
}

describe('vault encryption', () => {
  it('stores the whole vault encrypted and reads it back after a restart', async () => {
    const { kv, cipher, vault } = setup();
    await vault.add({ origin: 'example.com', username: 'ann', password: 's3cret!' });
    await vault.addNever('https://never.example');
    const raw = JSON.stringify(kv.get(VAULT_KEY, null));
    expect(raw).not.toContain('s3cret!');
    expect(raw).not.toContain('ann');
    expect(raw).not.toContain('never.example');
    expect(kv.get<{ enc: string }>(VAULT_KEY, { enc: '' }).enc).toBe('safeStorage');

    const reopened = createVault(kv, cipher);
    const state = await reopened.state();
    expect(state.logins).toHaveLength(1);
    expect(state.logins[0]).toMatchObject({ origin: 'https://example.com', username: 'ann', timesUsed: 0, lastUsedAt: null });
    expect(state.logins[0]).not.toHaveProperty('password');
    expect(state.never.map((n) => n.origin)).toEqual(['https://never.example']);
    expect(await reopened.reveal(state.logins[0].id)).toBe('s3cret!');
  });

  it('refuses to store anything when encryption is unavailable', async () => {
    const { kv, vault } = setup(false);
    await expect(vault.add({ origin: 'example.com', username: 'a', password: 'p' })).rejects.toThrow(NO_ENCRYPTION);
    await expect(vault.addNever('example.com')).rejects.toThrow(NO_ENCRYPTION);
    expect(kv.get(VAULT_KEY, null)).toBeNull();
    expect((await vault.state()).encryption).toBe(false);
  });

  it('keeps locked data untouched while the Keychain is unavailable', async () => {
    const { kv, cipher, vault } = setup();
    await vault.add({ origin: 'example.com', username: 'a', password: 'p' });
    const stored = kv.get(VAULT_KEY, null);
    cipher.on = false;
    const locked = createVault(kv, cipher);
    expect((await locked.state()).logins).toEqual([]);
    expect((await locked.state()).warnings.join(' ')).toMatch(/locked/);
    await expect(locked.add({ origin: 'b.com', username: 'b', password: 'p' })).rejects.toThrow();
    expect(kv.get(VAULT_KEY, null)).toEqual(stored);
    cipher.on = true;
    expect((await createVault(kv, cipher).state()).logins).toHaveLength(1);
  });

  it('backs up a vault that no longer decrypts instead of overwriting it', async () => {
    const { kv, cipher, vault } = setup();
    await vault.add({ origin: 'example.com', username: 'a', password: 'p' });
    const stored = kv.get(VAULT_KEY, null);
    cipher.failDecrypt = true;
    const broken = createVault(kv, cipher);
    expect((await broken.state()).logins).toEqual([]);
    expect((await broken.state()).warnings[0]).toMatch(/couldn't be decrypted/);
    expect(kv.get(BACKUP_KEY, null)).toEqual(stored);
    cipher.failDecrypt = false;
    await broken.add({ origin: 'new.com', username: 'n', password: 'p' });
    expect(kv.get(BACKUP_KEY, null)).toEqual(stored);
  });

  it('re-encrypts the vault when the Keychain asks for it, once', async () => {
    const { kv, cipher, vault } = setup();
    await vault.add({ origin: 'example.com', username: 'a', password: 'p' });
    const before = cipher.encryptions;
    cipher.rotate = true;
    const reopened = createVault(kv, cipher);
    expect((await reopened.state()).logins).toHaveLength(1);
    await reopened.state();
    await new Promise((r) => setTimeout(r, 0));
    expect(cipher.encryptions).toBe(before + 1); // decrypted once (cached), saved again once
    cipher.rotate = false;
    expect((await createVault(kv, cipher).state()).logins.map((l) => l.username)).toEqual(['a']);
  });

  it('queues overlapping saves so none is lost or overwritten by an older one', async () => {
    const { kv, cipher, vault } = setup();
    cipher.delays = [30, 0, 10]; // the first encryption is the slowest
    const added = await Promise.all([
      vault.add({ origin: 'a.com', username: 'a', password: 'p' }),
      vault.add({ origin: 'b.com', username: 'b', password: 'p' }),
      vault.addNever('never.com'),
    ]);
    expect(added[0].origin).toBe('https://a.com');
    const reopened = await createVault(kv, cipher).state();
    expect(reopened.logins.map((l) => l.origin)).toEqual(['https://a.com', 'https://b.com']);
    expect(reopened.never.map((n) => n.origin)).toEqual(['https://never.com']);
    // A failed change doesn't block the ones after it.
    const results = await Promise.allSettled([vault.add({ origin: 'a.com', username: 'a', password: 'dupe' }), vault.add({ origin: 'c.com', username: 'c', password: 'p' })]);
    expect(results.map((r) => r.status)).toEqual(['rejected', 'fulfilled']);
    expect((await createVault(kv, cipher).state()).logins).toHaveLength(3);
  });
});

describe('vault validation', () => {
  it('normalizes origins and rejects bad input', async () => {
    const { vault } = setup();
    expect((await vault.add({ origin: 'https://Example.com:443/login?x=1', username: 'a', password: 'p' })).origin).toBe('https://example.com');
    expect((await vault.add({ origin: 'http://localhost:3000/', username: 'a', password: 'p' })).origin).toBe('http://localhost:3000');
    await expect(vault.add({ origin: 'javascript:alert(1)', username: 'a', password: 'p' })).rejects.toThrow(/website address/);
    await expect(vault.add({ origin: 'ftp://x.com', username: 'a', password: 'p' })).rejects.toThrow(/website address/);
    await expect(vault.add({ origin: 'x.com', username: 'a', password: '' })).rejects.toThrow(/Enter a password/);
    await expect(vault.add({ origin: 'x.com', username: 'a', password: 'x'.repeat(1025) })).rejects.toThrow(/too long/);
    await expect(vault.add({ origin: 'x.com', username: 'a\nb', password: 'p' })).rejects.toThrow(/control/);
    await expect(vault.add({ origin: 'x.com', username: 42, password: 'p' })).rejects.toThrow(/text/);
    await expect(vault.add({ origin: 'example.com', username: 'a', password: 'other' })).rejects.toThrow(/already saved/);
    await expect(vault.reveal('nope')).rejects.toThrow(/no longer exists/);
    await expect(vault.reveal({})).rejects.toThrow(/no longer exists/);
  });

  it('updates, keeps the password when left empty, and prevents duplicates', async () => {
    const { vault, tick } = setup();
    const a = await vault.add({ origin: 'example.com', username: 'a', password: 'one' });
    const b = await vault.add({ origin: 'example.com', username: 'b', password: 'two' });
    tick();
    const updated = await vault.update(a.id, { username: 'alice', password: '' });
    expect(updated.username).toBe('alice');
    expect(updated.updatedAt).toBeGreaterThan(a.updatedAt);
    expect(await vault.reveal(a.id)).toBe('one');
    await expect(vault.update(b.id, { username: 'alice' })).rejects.toThrow(/Another saved password/);
    await vault.remove(b.id);
    expect((await vault.state()).logins.map((l) => l.username)).toEqual(['alice']);
  });

  it('sanitizes stored data: drops junk rows and duplicates', async () => {
    const clean = sanitizeVault({
      logins: [
        { id: 'aaaaaaaaaaaa', origin: 'https://a.com', username: 'x', password: 'p', createdAt: 5 },
        { id: 'aaaaaaaaaaaa', origin: 'https://b.com', username: 'x', password: 'p' },
        { origin: 'https://a.com', username: 'x', password: 'dupe' },
        { origin: 'https://a.com/path', username: 'y', password: 'p' },
        { origin: 'https://c.com', username: 'z', password: '' },
        'junk',
        null,
      ],
      never: [{ origin: 'https://n.com', addedAt: 1 }, { origin: 'https://n.com' }, { origin: 'nope' }],
    });
    expect(clean.logins.map((l) => l.origin)).toEqual(['https://a.com', 'https://b.com']);
    expect(clean.logins[1].id).not.toBe('aaaaaaaaaaaa');
    expect(clean.logins[0]).toMatchObject({ updatedAt: 5, lastUsedAt: null, timesUsed: 0 });
    expect(clean.never).toEqual([{ origin: 'https://n.com', addedAt: 1 }]);
    expect(sanitizeVault('garbage')).toEqual({ logins: [], never: [] });
  });
});

describe('captured logins', () => {
  it('classifies submissions as new, same, update or never', async () => {
    const { vault } = setup();
    const o = 'https://example.com';
    expect(await vault.classify(o, 'ann', 'pw')).toEqual({ kind: 'new' });
    const saved = await vault.upsert(o, 'ann', 'pw');
    expect(saved).toMatchObject({ timesUsed: 1 });
    expect(await vault.classify(o, 'ann', 'pw')).toEqual({ kind: 'same', id: saved.id });
    expect(await vault.classify(o, 'ann', 'new-pw')).toEqual({ kind: 'update', id: saved.id });
    expect(await vault.classify('https://other.example.com', 'ann', 'pw')).toEqual({ kind: 'new' });
    await vault.addNever(o);
    expect(await vault.classify(o, 'ann', 'pw')).toEqual({ kind: 'never' });
    await vault.removeNever(o);
    expect((await vault.classify(o, 'ann', 'pw')).kind).toBe('same');
  });

  it('upsert replaces the password; forOrigin lists the most recently used first', async () => {
    const { vault, tick } = setup();
    const o = 'https://example.com';
    const a = await vault.upsert(o, 'a', 'one');
    tick(10);
    await vault.upsert(o, 'b', 'two');
    tick(10);
    await vault.markUsed(a.id);
    expect((await vault.forOrigin(o)).map((l) => l.username)).toEqual(['a', 'b']);
    tick(10);
    await vault.upsert(o, 'b', 'three');
    expect((await vault.forOrigin(o)).map((l) => [l.username, l.password])).toEqual([
      ['b', 'three'],
      ['a', 'one'],
    ]);
    expect(await vault.forOrigin('http://example.com')).toEqual([]);
  });

  it('imports many logins in one go with counts', async () => {
    const { vault } = setup();
    await vault.add({ origin: 'a.com', username: 'x', password: 'same' });
    await vault.add({ origin: 'b.com', username: 'y', password: 'old' });
    const counts = await vault.importLogins(
      [
        { origin: 'https://a.com/login', username: 'x', password: 'same' },
        { origin: 'https://b.com', username: 'y', password: 'new' },
        { origin: 'https://c.com', username: 'z', password: 'p', createdAt: 77, timesUsed: 3 },
        { origin: 'android://hash@com.app', username: 'z', password: 'p' },
        { origin: 'https://d.com', username: 'z', password: '' },
      ],
      ['https://never.com/x', 'https://never.com', 'bad url'],
    );
    expect(counts).toEqual({ imported: 1, updated: 1, skipped: 3, neverSites: 1 });
    const c = (await vault.state()).logins.find((l) => l.origin === 'https://c.com')!;
    expect(c).toMatchObject({ createdAt: 77, timesUsed: 3 });
    expect((await vault.forOrigin('https://b.com'))[0].password).toBe('new');
  });
});
