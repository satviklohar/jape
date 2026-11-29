import crypto from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { CHECKUP_KEY, createCheckup, HIBP_RANGE_URL, isSimplePattern, parseRangeResponse, reusedSites, sha1Hex, siteName, weakReason, type RangeFetch } from '../src/passwords/checkup';
import { createVault, type Cipher } from '../src/passwords/vault';
import { memoryDb } from './helpers';

const fakeCipher = () => {
  const c = {
    on: true,
    rotate: false,
    encryptions: 0,
    available: async () => c.on,
    encrypt: async (plain: string) => {
      c.encryptions++;
      return 'ENC:' + Buffer.from(plain).toString('base64');
    },
    decrypt: async (b64: string) => ({ text: Buffer.from(b64.slice(4), 'base64').toString(), reEncrypt: c.rotate }),
  };
  return c satisfies Cipher;
};

const at = { origin: 'https://example.com', username: 'ann.smith@mail.com' };

describe('weak passwords', () => {
  it.each([
    ['Ab1!xyz', 'short'],
    ['password', 'common'],
    ['Password123!', 'common'],
    ['QWERTYUIOP', 'common'],
    ['19870412', 'digits'],
    ['aaaaaaaaaa', 'pattern'],
    ['abcabcabc', 'pattern'],
    ['abcdefghij', 'pattern'],
    ['sdfghjkl', 'pattern'],
    ['zyxwvutsr', 'pattern'],
    ['MyExample!2024x', 'site'],
    ['ann.smith-rocks7', 'username'],
  ])('%s is weak (%s)', (password, reason) => {
    expect(weakReason(password, at)).toBe(reason);
  });

  it.each(['t7#Kq9vLm2!p', 'correct horse battery staple', 'Xq4-mZ8r-Lp2w'])('%s is not weak', (password) => {
    expect(weakReason(password, at)).toBeNull();
  });

  it('works out site names and simple patterns', () => {
    expect(siteName('https://accounts.google.co.uk')).toBe('google');
    expect(siteName('https://192.168.0.1')).toBeNull();
    expect(siteName('https://x.com')).toBeNull();
    expect(isSimplePattern('1q2w3e4r5t')).toBe(true);
    expect(isSimplePattern('Tr0ub4dor&3')).toBe(false);
  });
});

describe('reused passwords', () => {
  it('flags a password used on two or more sites, not two accounts on one site', () => {
    const reused = reusedSites([
      { id: 'a', origin: 'https://mail.example.com', password: 'same-Pass-1' },
      { id: 'b', origin: 'https://www.example.com', password: 'same-Pass-1' },
      { id: 'c', origin: 'https://shop.test', password: 'other-Pass-2' },
      { id: 'd', origin: 'https://bank.test', password: 'other-Pass-2' },
      { id: 'e', origin: 'https://news.test', password: 'other-Pass-2' },
      { id: 'f', origin: 'https://solo.test', password: 'unique-Pass-3' },
    ]);
    expect([...reused.entries()].sort()).toEqual([
      ['c', 3],
      ['d', 3],
      ['e', 3],
    ]);
  });
});

describe('Have I Been Pwned range API', () => {
  it('hashes with SHA-1 (upper-case hex)', () => {
    expect(sha1Hex('password')).toBe('5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8');
    expect(sha1Hex('password').slice(0, 5)).toBe('5BAA6');
  });

  it('parses an answer and drops padding entries', () => {
    const body = ['1E4C9B93F3F0682250B6CF8331B7EE68FD8:9659365', '011053FD0102E94D6AE2F8B83D76FAF94F6:0', '\r', 'garbage', '00D4F6E8FA6EECAD2A3AA415EEC418D38EC:2\r'].join('\n');
    const parsed = parseRangeResponse(body);
    expect(parsed.get('1E4C9B93F3F0682250B6CF8331B7EE68FD8')).toBe(9659365);
    expect(parsed.get('00D4F6E8FA6EECAD2A3AA415EEC418D38EC')).toBe(2);
    expect(parsed.has('011053FD0102E94D6AE2F8B83D76FAF94F6')).toBe(false);
    expect(parsed.size).toBe(2);
  });
});

/** A fake HIBP: answers ranges from a list of leaked passwords (with padding), records requests. */
function fakeHibp(leaked: Record<string, number>) {
  const requests: { url: string; headers: Record<string, string> }[] = [];
  const state = { fail: null as null | 'offline' | 429 | 'html' };
  const fetch: RangeFetch = async (url, init) => {
    requests.push({ url, headers: init.headers });
    if (state.fail === 'offline') throw new Error('net::ERR_INTERNET_DISCONNECTED');
    if (state.fail === 429) return { ok: false, status: 429, text: async () => '' };
    if (state.fail === 'html') return { ok: true, status: 200, text: async () => '<html>Sign in to Wi-Fi</html>' };
    const prefix = url.slice(HIBP_RANGE_URL.length);
    const lines = Object.entries(leaked)
      .map(([pw, n]) => [sha1Hex(pw), n] as const)
      .filter(([h]) => h.startsWith(prefix))
      .map(([h, n]) => `${h.slice(5)}:${n}`);
    // Padding: random suffixes with a count of 0.
    for (let i = 0; i < 5; i++) lines.push(`${crypto.randomBytes(18).toString('hex').slice(0, 35).toUpperCase()}:0`);
    return { ok: true, status: 200, text: async () => lines.join('\r\n') };
  };
  return { fetch, requests, state };
}

function setup(leaked: Record<string, number> = {}) {
  const { kv } = memoryDb();
  const cipher = fakeCipher();
  let t = 1_000_000;
  const vault = createVault(kv, cipher, { now: () => t });
  const hibp = fakeHibp(leaked);
  const make = () => createCheckup({ logins: () => vault.all(), kv, cipher, fetch: hibp.fetch, now: () => t });
  return { kv, cipher, vault, hibp, checkup: make(), make, tick: (ms = 1000) => (t += ms) };
}

describe('Password Checkup', () => {
  it('summarises weak and reused locally, and breached stays null until a leak check', async () => {
    const { vault, checkup, hibp } = setup();
    await vault.add({ origin: 'a.test', username: 'u', password: 'password' });
    await vault.add({ origin: 'b.test', username: 'u', password: 'Strong-but-Shared-91' });
    await vault.add({ origin: 'c.test', username: 'u', password: 'Strong-but-Shared-91' });
    await vault.add({ origin: 'd.test', username: 'u', password: 'k9#Vt2!qLz8@w' });
    expect(await checkup.summary()).toEqual({ total: 4, weak: 1, reused: 2, breached: null, checkedAt: null, unchecked: 4 });
    const details = await checkup.details();
    expect(details.map((d) => [d.origin, d.issues])).toEqual([
      ['https://a.test', ['weak']],
      ['https://b.test', ['reused']],
      ['https://c.test', ['reused']],
    ]);
    expect(details[0]).toMatchObject({ weakReason: 'common', username: 'u' });
    expect(JSON.stringify(details)).not.toContain('Strong-but-Shared');
    expect(hibp.requests).toHaveLength(0); // nothing is sent until asked
  });

  it('checks leaks sending only 5-character hash prefixes, once per prefix', async () => {
    const { vault, checkup, hibp } = setup({ hunter2hunter2: 42 });
    await vault.add({ origin: 'a.test', username: 'u', password: 'hunter2hunter2' });
    await vault.add({ origin: 'b.test', username: 'u', password: 'hunter2hunter2' });
    await vault.add({ origin: 'c.test', username: 'u', password: 'k9#Vt2!qLz8@w' });
    const progress = vi.fn();
    const result = await checkup.checkLeaks(progress);
    expect(result).toEqual({ checked: 3, breached: 2, failed: 0 });
    expect(hibp.requests).toHaveLength(2);
    for (const r of hibp.requests) {
      expect(r.url).toMatch(/^https:\/\/api\.pwnedpasswords\.com\/range\/[0-9A-F]{5}$/);
      expect(r.headers['Add-Padding']).toBe('true');
      expect(r.url).not.toContain('hunter2');
    }
    expect(progress).toHaveBeenLastCalledWith({ done: 2, total: 2 });
    const s = await checkup.summary();
    expect(s).toMatchObject({ breached: 2, checkedAt: 1_000_000, unchecked: 0 });
    expect((await checkup.details()).find((d) => d.origin === 'https://a.test')).toMatchObject({ issues: ['breached', 'reused'], breachCount: 42, reusedOn: 2 });
  });

  it('keeps the result encrypted across restarts and drops it when a password changes', async () => {
    const { kv, vault, checkup, make, tick } = setup({ 'leaked-Pass-77': 3 });
    const a = await vault.add({ origin: 'a.test', username: 'u', password: 'leaked-Pass-77' });
    await vault.add({ origin: 'b.test', username: 'u', password: 'k9#Vt2!qLz8@w' });
    await checkup.checkLeaks();
    expect(JSON.stringify(kv.get(CHECKUP_KEY, null))).not.toContain('a.test');

    const reopened = make();
    expect(await reopened.summary()).toMatchObject({ breached: 1, unchecked: 0 });

    tick();
    await vault.update(a.id, { username: 'renamed' }); // same password: result still valid
    expect(await reopened.summary()).toMatchObject({ breached: 1, unchecked: 0 });
    await vault.update(a.id, { password: 'brand-New-Pass-5' });
    expect(await reopened.summary()).toMatchObject({ breached: 0, unchecked: 1 });
    await vault.add({ origin: 'c.test', username: 'u', password: 'another-One-8' });
    expect(await reopened.summary()).toMatchObject({ total: 3, breached: 0, unchecked: 2 });
  });

  it('re-encrypts the stored result when the Keychain asks for it', async () => {
    const { kv, cipher, vault, checkup, make } = setup({ 'leaked-Pass-77': 3 });
    await vault.add({ origin: 'a.test', username: 'u', password: 'leaked-Pass-77' });
    await checkup.checkLeaks();
    const stored = kv.get(CHECKUP_KEY, null);
    cipher.rotate = true;
    const before = cipher.encryptions;
    expect(await make().summary()).toMatchObject({ breached: 1 });
    await new Promise((r) => setTimeout(r, 0));
    expect(cipher.encryptions).toBe(before + 1);
    expect(kv.get(CHECKUP_KEY, null)).toEqual(stored); // same content, sealed again
  });

  it('reports offline, rate limits and bad answers without changing the last result', async () => {
    const { vault, checkup, hibp } = setup();
    await vault.add({ origin: 'a.test', username: 'u', password: 'k9#Vt2!qLz8@w' });
    hibp.state.fail = 'offline';
    await expect(checkup.checkLeaks()).rejects.toThrow(/Couldn't reach Have I Been Pwned/);
    hibp.state.fail = 429;
    await expect(checkup.checkLeaks()).rejects.toThrow(/limiting requests/);
    hibp.state.fail = 'html';
    await expect(checkup.checkLeaks()).rejects.toThrow(/couldn't be read/);
    expect((await checkup.summary()).breached).toBeNull();
  });

  it('joins a running check instead of starting another', async () => {
    const { vault, checkup, hibp } = setup();
    await vault.add({ origin: 'a.test', username: 'u', password: 'k9#Vt2!qLz8@w' });
    const [r1, r2] = await Promise.all([checkup.checkLeaks(), checkup.checkLeaks()]);
    expect(r1).toBe(r2);
    expect(hibp.requests).toHaveLength(1);
  });

  it('refuses to check an empty vault', async () => {
    const { checkup } = setup();
    await expect(checkup.checkLeaks()).rejects.toThrow(/no saved passwords/);
  });
});
