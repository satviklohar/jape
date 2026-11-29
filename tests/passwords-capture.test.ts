import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { displayHost, isSecureOrigin, normalizeOrigin, pageOrigin } from '../src/passwords/origin';
import { createOfferBook } from '../src/passwords/offers';
import { createSubmissionTracker, type Submission } from '../src/passwords/submissions';

describe('origin rules', () => {
  it('normalizes typed addresses and URLs to an origin', () => {
    expect(normalizeOrigin('example.com')).toBe('https://example.com');
    expect(normalizeOrigin(' https://Sub.Example.com:8443/a/b?c#d ')).toBe('https://sub.example.com:8443');
    expect(normalizeOrigin('http://localhost:3000')).toBe('http://localhost:3000');
    expect(normalizeOrigin('https://user:pw@example.com/')).toBe('https://example.com');
    for (const bad of ['', 'javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,x', 'ftp://x.com', 'a b.com', 42, null]) {
      expect(normalizeOrigin(bad)).toBeNull();
    }
  });

  it('captures and fills only on https or local http', () => {
    expect(isSecureOrigin('https://example.com')).toBe(true);
    expect(isSecureOrigin('http://localhost:8080')).toBe(true);
    expect(isSecureOrigin('http://127.0.0.1')).toBe(true);
    expect(isSecureOrigin('http://app.localhost')).toBe(true);
    expect(isSecureOrigin('http://example.com')).toBe(false);
    expect(isSecureOrigin('http://localhost.evil.com')).toBe(false);
    expect(isSecureOrigin('https://example.com/path')).toBe(false); // not an origin
    expect(isSecureOrigin('null')).toBe(false);
  });

  it('derives the page origin from the sending frame and rejects frames that can lie', () => {
    const top = { origin: 'https://example.com', url: 'https://example.com/login', isMainFrame: true };
    expect(pageOrigin(top)).toBe('https://example.com');
    expect(pageOrigin({ ...top, isMainFrame: false })).toBeNull(); // iframes never
    expect(pageOrigin({ ...top, url: 'about:blank' })).toBeNull(); // inherits its opener's origin
    expect(pageOrigin({ ...top, url: 'https://evil.com/' })).toBeNull(); // origin/URL mismatch
    expect(pageOrigin({ origin: 'null', url: 'data:text/html,hi', isMainFrame: true })).toBeNull();
    expect(pageOrigin({ origin: 'http://example.com', url: 'http://example.com/', isMainFrame: true })).toBeNull();
    expect(pageOrigin({ origin: 'http://localhost:5173', url: 'http://localhost:5173/', isMainFrame: true })).toBe('http://localhost:5173');
  });

  it('shows hosts with non-default ports', () => {
    expect(displayHost('https://example.com')).toBe('example.com');
    expect(displayHost('http://localhost:3000')).toBe('localhost:3000');
  });
});

describe('save offers', () => {
  const creds = { kind: 'save' as const, origin: 'https://example.com', username: 'ann', password: 'pw' };

  it('hands out credentials once, by id', () => {
    const book = createOfferBook();
    const { id, expiresIn } = book.add(creds);
    expect(expiresIn).toBe(120000);
    expect(id).toMatch(/^[A-Za-z0-9_-]{20,}$/);
    expect(book.take(id)).toEqual(creds);
    expect(book.take(id)).toBeNull();
    expect(book.take('made-up')).toBeNull();
    expect(book.take(undefined)).toBeNull();
  });

  it('forgets offers after they expire', () => {
    let t = 0;
    const book = createOfferBook({ ttlMs: 1000, now: () => t });
    const a = book.add(creds);
    t = 999;
    const b = book.add({ ...creds, username: 'bob' });
    t = 1000;
    expect(book.take(a.id)).toBeNull();
    expect(book.size()).toBe(1);
    t = 1998;
    expect(book.take(b.id)?.username).toBe('bob');
  });

  it('replaces an older offer for the same login and caps how many are kept', () => {
    const book = createOfferBook();
    const first = book.add(creds);
    const second = book.add({ ...creds, password: 'newer' });
    expect(book.take(first.id)).toBeNull();
    expect(book.take(second.id)?.password).toBe('newer');
    for (let i = 0; i < 30; i++) book.add({ ...creds, username: `u${i}` });
    expect(book.size()).toBe(20);
  });
});

describe('submission tracking', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const sub: Submission = { origin: 'https://example.com', username: 'ann', password: 'pw' };
  const tracker = () => {
    const logins: Submission[] = [];
    let t = 0;
    const tr = createSubmissionTracker({ onLogin: (_k, s) => logins.push(s), now: () => t, graceMs: 3000, maxAgeMs: 60000 });
    return { tr, logins, advance: (ms: number) => ((t += ms), vi.advanceTimersByTime(ms)) };
  };

  it('offers after a navigation when the login form does not come back', () => {
    const { tr, logins, advance } = tracker();
    tr.submitted(1, sub);
    tr.navigated(1);
    advance(2999);
    expect(logins).toEqual([]);
    advance(1);
    expect(logins).toEqual([sub]);
    expect(tr.size()).toBe(0);
  });

  it('drops the submission when the same site shows the login form again (wrong password)', () => {
    const { tr, logins, advance } = tracker();
    tr.submitted(1, sub);
    tr.navigated(1);
    tr.formSeen(1, 'https://example.com');
    advance(5000);
    expect(logins).toEqual([]);
  });

  it('ignores a login form on another site (redirect after sign-in)', () => {
    const { tr, logins, advance } = tracker();
    tr.submitted(1, sub);
    tr.navigated(1);
    tr.formSeen(1, 'https://other.com');
    advance(3000);
    expect(logins).toEqual([sub]);
  });

  it('offers right away when the password field disappears without navigation', () => {
    const { tr, logins } = tracker();
    tr.submitted(2, sub);
    tr.formSeen(2, sub.origin); // before any navigation this means nothing
    tr.formGone(2);
    expect(logins).toEqual([sub]);
  });

  it('forgets stale submissions and closed pages', () => {
    const { tr, logins, advance } = tracker();
    tr.submitted(1, sub);
    advance(61000);
    tr.navigated(1);
    tr.formGone(1);
    advance(5000);
    tr.submitted(2, sub);
    tr.forget(2);
    tr.formGone(2);
    expect(logins).toEqual([]);
  });

  it('keeps only the newest submission per page', () => {
    const { tr, logins } = tracker();
    tr.submitted(1, sub);
    tr.submitted(1, { ...sub, password: 'second try' });
    tr.formGone(1);
    expect(logins).toEqual([{ ...sub, password: 'second try' }]);
  });
});
