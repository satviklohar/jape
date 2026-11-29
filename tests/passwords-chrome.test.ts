import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { createBookmarksStore } from '../src/bookmarks/bookmarks-store';
import { createHistoryStore } from '../src/history/history-store';
import { parseChromeBookmarks } from '../src/passwords/chrome/chrome-bookmarks';
import { CHROME_IV, chromeKey, decryptChromePassword, domainCandidates, stripDomainHash } from '../src/passwords/chrome/chrome-crypto';
import { importFromChrome } from '../src/passwords/chrome/chrome-import';
import { listChromeProfiles } from '../src/passwords/chrome/chrome-profiles';
import { chromeTimeToMs } from '../src/passwords/chrome/chrome-time';
import { createVault, type Cipher } from '../src/passwords/vault';
import { memoryDb } from './helpers';

/** JavaScript ms → Chrome's microseconds since 1601. */
const toChrome = (ms: number) => (BigInt(ms) + 11644473600000n) * 1000n;

/** Encrypts like Chrome on macOS: AES-128-CBC, PBKDF2 key, IV of spaces, "v10" prefix. */
function chromeEncrypt(plain: Buffer | string, keychainPassword: string): Buffer {
  const cipher = crypto.createCipheriv('aes-128-cbc', chromeKey(keychainPassword), CHROME_IV);
  return Buffer.concat([Buffer.from('v10'), cipher.update(plain), cipher.final()]);
}

const tmpDirs: string[] = [];
const tmp = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jape-pw-test-'));
  tmpDirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe('Chrome time', () => {
  it('converts microseconds since 1601 to JavaScript time', () => {
    const ms = Date.UTC(2024, 4, 17, 12, 30, 45, 123);
    expect(chromeTimeToMs(toChrome(ms))).toBe(ms);
    expect(chromeTimeToMs(String(toChrome(ms)))).toBe(ms);
    expect(chromeTimeToMs(13_000_000_000_000_000)).toBe(Math.floor(13_000_000_000_000_000 / 1000) - 11644473600000);
    expect(chromeTimeToMs(11644473600000000n)).toBeNull(); // exactly 1970: treated as "no time"
    for (const bad of [0, 0n, '0', '', 'abc', -5, null, undefined, '1e20']) expect(chromeTimeToMs(bad)).toBeNull();
  });
});

describe('Chrome bookmarks', () => {
  it('flattens folders from all roots and keeps only web links', () => {
    const added = Date.UTC(2023, 0, 2);
    const file = {
      roots: {
        bookmark_bar: {
          type: 'folder',
          children: [
            { type: 'url', name: 'Example', url: 'https://example.com/', date_added: String(toChrome(added)) },
            { type: 'folder', name: 'Dev', children: [{ type: 'folder', children: [{ type: 'url', name: '', url: 'http://deep.test/a' }] }] },
            { type: 'url', name: 'Bookmarklet', url: 'javascript:alert(1)' },
          ],
        },
        other: { type: 'folder', children: [{ type: 'url', name: 'Settings', url: 'chrome://settings' }] },
        synced: { type: 'folder', children: [{ type: 'url', name: 'Phone', url: 'https://m.example.org' }] },
        junk: { type: 'folder', children: [{ type: 'url', name: 'Ignored', url: 'https://ignored.test' }] },
      },
    };
    const { bookmarks, skipped } = parseChromeBookmarks(JSON.stringify(file));
    expect(bookmarks).toEqual([
      { url: 'https://example.com/', title: 'Example', addedAt: added },
      { url: 'http://deep.test/a', title: 'http://deep.test/a', addedAt: null },
      { url: 'https://m.example.org', title: 'Phone', addedAt: null },
    ]);
    expect(skipped).toBe(2);
    expect(() => parseChromeBookmarks('{"nope":1}')).toThrow(/bookmarks file/);
  });
});

describe('Chrome password decryption', () => {
  it('decrypts what Chrome encrypted with the Keychain password', () => {
    const value = chromeEncrypt('hunter2 – ünïcödé', 'keychain-secret');
    expect(decryptChromePassword(value, chromeKey('keychain-secret'))).toBe('hunter2 – ünïcödé');
  });

  it('returns null for a wrong key, unknown prefix or corrupt data', () => {
    const value = chromeEncrypt('hunter2', 'right');
    expect(decryptChromePassword(value, chromeKey('wrong'))).toBeNull();
    expect(decryptChromePassword(Buffer.concat([Buffer.from('v20'), value.subarray(3)]), chromeKey('right'))).toBeNull();
    expect(decryptChromePassword(value.subarray(0, value.length - 3), chromeKey('right'))).toBeNull();
    expect(decryptChromePassword(Buffer.from('plain'), chromeKey('right'))).toBeNull();
  });

  it('strips a leading SHA-256 domain hash (newer Chrome versions)', () => {
    const hash = crypto.createHash('sha256').update('example.com').digest();
    const value = chromeEncrypt(Buffer.concat([hash, Buffer.from('p@ssw0rd')]), 'k');
    expect(decryptChromePassword(value, chromeKey('k'), domainCandidates('https://example.com/login', 'https://example.com/'))).toBe('p@ssw0rd');
    // Unknown hashed string: detected because the first 32 bytes aren't text.
    const other = crypto.createHash('sha256').update('something-else').digest();
    expect(decryptChromePassword(chromeEncrypt(Buffer.concat([other, Buffer.from('pw')]), 'k'), chromeKey('k'))).toBe('pw');
  });

  it('never strips from a plain password, even a long one', () => {
    const long = Buffer.from('a'.repeat(40));
    expect(stripDomainHash(long).toString()).toBe('a'.repeat(40));
    expect(stripDomainHash(Buffer.from('short')).toString()).toBe('short');
  });
});

// A fake Chrome data directory with two profiles.
function makeChromeDir() {
  const dir = tmp();
  fs.writeFileSync(
    path.join(dir, 'Local State'),
    JSON.stringify({ profile: { info_cache: { Default: { name: 'Personal', user_name: 'me@example.com' }, 'Profile 2': { name: 'Work' }, '../evil': { name: 'x' } } } }),
  );
  const def = path.join(dir, 'Default');
  fs.mkdirSync(def);
  fs.mkdirSync(path.join(dir, 'Profile 2'));
  fs.writeFileSync(path.join(dir, 'Profile 2', 'Bookmarks'), JSON.stringify({ roots: {} }));
  fs.mkdirSync(path.join(dir, 'Profile 9')); // no data: not listed
  fs.mkdirSync(path.join(dir, 'System Profile'));
  fs.writeFileSync(path.join(dir, 'System Profile', 'History'), '');
  return { dir, def };
}

describe('Chrome profiles', () => {
  it('lists profiles with names from Local State and the data they have', () => {
    const { dir, def } = makeChromeDir();
    fs.writeFileSync(path.join(def, 'History'), '');
    fs.writeFileSync(path.join(def, 'Login Data'), '');
    expect(listChromeProfiles(dir)).toEqual({
      dataDir: dir,
      profiles: [
        { dir: 'Default', name: 'Personal', email: 'me@example.com', has: { bookmarks: false, history: true, passwords: true } },
        { dir: 'Profile 2', name: 'Work', email: null, has: { bookmarks: true, history: false, passwords: false } },
      ],
    });
    expect(listChromeProfiles(path.join(dir, 'missing'))).toEqual({ dataDir: null, profiles: [] });
  });
});

describe('importing a Chrome profile', () => {
  const KEYCHAIN = 'chrome-keychain-pw';
  const fakeCipher: Cipher = {
    available: async () => true,
    encrypt: async (s) => Buffer.from(s).toString('base64'),
    decrypt: async (s) => ({ text: Buffer.from(s, 'base64').toString(), reEncrypt: false }),
  };

  function fixtureProfile() {
    const profileDir = tmp();
    fs.writeFileSync(
      path.join(profileDir, 'Bookmarks'),
      JSON.stringify({ roots: { bookmark_bar: { type: 'folder', children: [{ type: 'url', name: 'A', url: 'https://a.test/' }, { type: 'url', name: 'Dup', url: 'https://dup.test/' }, { type: 'url', name: 'JS', url: 'javascript:0' }] } } }),
    );

    const history = new DatabaseSync(path.join(profileDir, 'History'));
    history.exec('CREATE TABLE urls (id INTEGER PRIMARY KEY, url TEXT, title TEXT); CREATE TABLE visits (id INTEGER PRIMARY KEY, url INTEGER, visit_time INTEGER);');
    history.prepare('INSERT INTO urls VALUES (?, ?, ?)').run(1, 'https://a.test/page', 'Page A');
    history.prepare('INSERT INTO urls VALUES (?, ?, ?)').run(2, 'chrome://newtab', 'New tab');
    const visit = history.prepare('INSERT INTO visits (url, visit_time) VALUES (?, ?)');
    visit.run(1, toChrome(Date.UTC(2024, 0, 1, 10)));
    visit.run(1, toChrome(Date.UTC(2024, 0, 1, 10, 5))); // merged into the previous visit (same page, 5 min later)
    visit.run(1, toChrome(Date.UTC(2024, 0, 3)));
    visit.run(2, toChrome(Date.UTC(2024, 0, 4)));
    history.close();

    const logins = new DatabaseSync(path.join(profileDir, 'Login Data'));
    logins.exec(
      'CREATE TABLE logins (origin_url TEXT, username_value TEXT, password_value BLOB, signon_realm TEXT, date_created INTEGER, date_last_used INTEGER, times_used INTEGER, blacklisted_by_user INTEGER)',
    );
    const add = logins.prepare('INSERT INTO logins VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    const created = toChrome(Date.UTC(2022, 5, 1));
    add.run('https://site.test/login', 'ann', chromeEncrypt('ann-pw', KEYCHAIN), 'https://site.test/', created, 0, 4, 0);
    add.run('https://other.test/', 'bob', chromeEncrypt('bob-pw', 'some other key'), 'https://other.test/', created, 0, 0, 0);
    add.run('https://fed.test/', 'fed', Buffer.alloc(0), 'https://fed.test/', created, 0, 0, 0);
    add.run('android://abc@com.example/', 'x', chromeEncrypt('x', KEYCHAIN), 'android://abc@com.example/', created, 0, 0, 0);
    add.run('https://blocked.test/', '', Buffer.alloc(0), 'https://blocked.test/', created, 0, 0, 1);
    logins.close();
    return profileDir;
  }

  function deps(profileDir: string, keychain: () => Promise<string>) {
    const { db, kv } = memoryDb();
    const bookmarks = createBookmarksStore(db);
    const history = createHistoryStore(db);
    const vault = createVault(kv, fakeCipher);
    bookmarks.add({ url: 'https://dup.test/', title: 'Already here' });
    const steps: string[] = [];
    const tmpRoot = tmp();
    return {
      bookmarks,
      history,
      vault,
      steps,
      tmpRoot,
      d: { profileDir, bookmarks, history, saveLogins: vault.importLogins, keychainPassword: keychain, onStep: (s: string) => steps.push(s), tmpRoot },
    };
  }

  it('imports bookmarks, history and passwords with counts, and cleans up its copies', async () => {
    const t = deps(fixtureProfile(), async () => KEYCHAIN);
    const result = await importFromChrome({ profile: 'Default', bookmarks: true, history: true, passwords: true }, t.d);
    expect(result.bookmarks).toEqual({ imported: 1, skipped: 2 });
    expect(result.history).toEqual({ imported: 2, skipped: 2 });
    expect(result.passwords).toEqual({ imported: 1, updated: 0, skipped: 2, failed: 1, neverSites: 1 });
    expect(t.steps).toEqual(['bookmarks', 'history', 'passwords', 'keychain', 'passwords']);

    expect(t.history.list().map((h) => [h.url, h.visitedAt])).toEqual([
      ['https://a.test/page', Date.UTC(2024, 0, 3)],
      ['https://a.test/page', Date.UTC(2024, 0, 1, 10)],
    ]);
    const state = await t.vault.state();
    expect(state.logins).toHaveLength(1);
    expect(state.logins[0]).toMatchObject({ origin: 'https://site.test', username: 'ann', createdAt: Date.UTC(2022, 5, 1), lastUsedAt: null, timesUsed: 4 });
    expect(await t.vault.reveal(state.logins[0].id)).toBe('ann-pw');
    expect(state.never.map((n) => n.origin)).toEqual(['https://blocked.test']);
    expect(fs.readdirSync(t.tmpRoot)).toEqual([]);

    // Importing again adds nothing new.
    const again = await importFromChrome({ profile: 'Default', bookmarks: true, history: true, passwords: true }, t.d);
    expect(again.bookmarks?.imported).toBe(0);
    expect(again.history?.imported).toBe(0);
    expect(again.passwords).toMatchObject({ imported: 0, skipped: 3, neverSites: 0 });
  });

  it('still imports everything else when Keychain access is denied', async () => {
    const t = deps(fixtureProfile(), async () => {
      throw new Error('macOS did not allow it');
    });
    const result = await importFromChrome({ profile: 'Default', bookmarks: true, history: false, passwords: true }, t.d);
    expect(result.bookmarks?.imported).toBe(1);
    expect(result.history).toBeUndefined();
    expect(result.passwords).toEqual({ imported: 0, updated: 0, skipped: 4, failed: 0, neverSites: 1, error: 'macOS did not allow it' });
    expect((await t.vault.state()).logins).toEqual([]);
    expect(fs.readdirSync(t.tmpRoot)).toEqual([]);
  });

  it('reports a broken file without failing the other parts', async () => {
    const profileDir = fixtureProfile();
    fs.writeFileSync(path.join(profileDir, 'History'), 'not a database');
    fs.writeFileSync(path.join(profileDir, 'Bookmarks'), '{ broken');
    const t = deps(profileDir, async () => KEYCHAIN);
    const result = await importFromChrome({ profile: 'Default', bookmarks: true, history: true, passwords: true }, t.d);
    expect(result.bookmarks?.error).toMatch(/Bookmarks couldn't be read/);
    expect(result.history?.error).toMatch(/History couldn't be read/);
    expect(result.passwords?.imported).toBe(1);
  });

  it('does not ask the Keychain when passwords cannot be stored', async () => {
    let asked = false;
    const t = deps(fixtureProfile(), async () => ((asked = true), KEYCHAIN));
    const result = await importFromChrome({ profile: 'Default', bookmarks: false, history: false, passwords: true }, { ...t.d, saveLogins: null });
    expect(result.passwords?.error).toMatch(/Secure storage/);
    expect(asked).toBe(false);
  });
});
