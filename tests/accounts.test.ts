import { describe, expect, it } from 'vitest';
import { cleanProfile, createProfileStore } from '../src/accounts/profile';
import { findEmailInText, parseListAccounts, plainChromeUserAgent, signInUserAgent } from '../src/accounts/google-accounts';
import { memoryDb } from './helpers';

describe('profile', () => {
  it('normalises and validates', () => {
    expect(cleanProfile({ email: ' Ann@Example.COM ' })).toEqual({ email: 'ann@example.com', name: '', picture: null, provider: 'email' });
    expect(cleanProfile({ email: 'nope' })).toBeNull();
    expect(cleanProfile(null)).toBeNull();
    expect(cleanProfile({ email: 'a@b.co', picture: 'http://insecure/x.png', provider: 'google' })?.picture).toBeNull();
  });

  it('stores and clears', () => {
    const { kv } = memoryDb();
    const store = createProfileStore(kv);
    store.set(cleanProfile({ email: 'a@b.co', provider: 'google', name: 'Ann' })!);
    expect(createProfileStore(kv).get()?.name).toBe('Ann');
    store.clear();
    expect(createProfileStore(kv).get()).toBeNull();
  });
});

describe('Google account parsing', () => {
  const sample = JSON.stringify([
    'gaia.l.a.r',
    [['gaia.l.a', 1, 'Ann Lee', 'ann.lee@gmail.com', 'https://lh3.googleusercontent.com/a/photo', 1, 1, 0, null, 1, '1234']],
  ]);

  it('reads the active account from ListAccounts', () => {
    expect(parseListAccounts(sample)).toEqual({ email: 'ann.lee@gmail.com', name: 'Ann Lee', picture: 'https://lh3.googleusercontent.com/a/photo', provider: 'google' });
    expect(parseListAccounts(`)]}'\n${sample}`)?.email).toBe('ann.lee@gmail.com');
  });

  it('returns null for signed-out or unexpected responses', () => {
    expect(parseListAccounts('["gaia.l.a.r",[]]')).toBeNull();
    expect(parseListAccounts('<html>')).toBeNull();
    expect(parseListAccounts('{}')).toBeNull();
  });

  it('falls back to an email found in page text', () => {
    expect(findEmailInText('Welcome, Ann\nann@example.org\nManage')?.email).toBe('ann@example.org');
    expect(findEmailInText('no email here')).toBeNull();
  });

  it('builds user agents', () => {
    const ua = 'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) jape/0.2.0 Chrome/156.0.0.0 Electron/45.5.0 Safari/537.36';
    expect(plainChromeUserAgent(ua)).toBe('Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36');
    expect(signInUserAgent('darwin')).toMatch(/Macintosh.*Firefox\//);
    expect(signInUserAgent('win32')).toMatch(/Windows NT/);
  });
});
