import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BLOCKLIST,
  MAX_REMAINING_MINUTES,
  addFocusedMinutes,
  blockedEntryFor,
  dayKey,
  extendSession,
  focusedMinutes,
  formatClock,
  formatMinutes,
  minutesLeftLabel,
  normalizeHost,
  remainingMs,
  restoreSession,
  sanitizeBlocklist,
  startSession,
} from '../src/focus/focus-logic';
import { blockPageUrl, buildBlockPage, escapeHtml, isBlockPageUrl } from '../src/focus/block-page';
import { BLOCKLIST_KEY, SESSION_KEY, STATS_KEY, createFocusStore } from '../src/focus/focus-store';
import { memoryDb } from './helpers';

const MIN = 60_000;
const T0 = new Date(2026, 10, 28, 10, 0, 0).getTime(); // local 10:00

describe('blocklist hosts', () => {
  it('normalizes what people type', () => {
    expect(normalizeHost('YouTube.com')).toBe('youtube.com');
    expect(normalizeHost('https://www.YouTube.com:443/watch?v=1')).toBe('youtube.com');
    expect(normalizeHost('  m.reddit.com.  ')).toBe('m.reddit.com');
    expect(normalizeHost('twitch.tv/somebody')).toBe('twitch.tv');
    expect(normalizeHost('http://news.ycombinator.com:8080')).toBe('news.ycombinator.com');
  });

  it('rejects things that are not sites', () => {
    for (const bad of ['', '   ', 'localhost', 'not a site', 'file:///etc/passwd', 'javascript:alert(1)', 'ftp://x.com', '.com', 'a..b', 'x'.repeat(400)]) {
      expect(normalizeHost(bad), bad).toBeNull();
    }
  });

  it('cleans lists: dedupes, drops junk, folds www.', () => {
    expect(sanitizeBlocklist(['youtube.com', 'www.youtube.com', 'YOUTUBE.COM', 'nope', 42, null, 'x.com'])).toEqual(['youtube.com', 'x.com']);
    expect(sanitizeBlocklist('youtube.com')).toEqual([]);
  });

  it('matches exact hosts and subdomains, any case or port', () => {
    const list = sanitizeBlocklist(DEFAULT_BLOCKLIST);
    expect(blockedEntryFor('https://youtube.com/', list)).toBe('youtube.com');
    expect(blockedEntryFor('https://www.youtube.com/watch?v=1', list)).toBe('youtube.com');
    expect(blockedEntryFor('https://m.youtube.com/', list)).toBe('youtube.com');
    expect(blockedEntryFor('https://WWW.YouTube.COM:8443/', list)).toBe('youtube.com');
    expect(blockedEntryFor('http://old.reddit.com', list)).toBe('reddit.com');
    expect(blockedEntryFor('https://x.com/home', list)).toBe('x.com');
    expect(blockedEntryFor('https://youtube.com./', list)).toBe('youtube.com');
  });

  it('does not match look-alikes or non-web pages', () => {
    const list = ['youtube.com', 'x.com'];
    expect(blockedEntryFor('https://notyoutube.com/', list)).toBeNull();
    expect(blockedEntryFor('https://youtube.com.evil.net/', list)).toBeNull();
    expect(blockedEntryFor('https://box.com/', list)).toBeNull();
    expect(blockedEntryFor('https://example.com/?q=youtube.com', list)).toBeNull();
    expect(blockedEntryFor('data:text/html,youtube.com', list)).toBeNull();
    expect(blockedEntryFor('file:///Users/me/youtube.com.html', list)).toBeNull();
    expect(blockedEntryFor('about:blank', list)).toBeNull();
    expect(blockedEntryFor('not a url', list)).toBeNull();
  });

  it('never blocks Google sign-in', () => {
    const list = ['google.com', 'youtube.com'];
    expect(blockedEntryFor('https://accounts.google.com/signin', list)).toBeNull();
    expect(blockedEntryFor('https://accounts.youtube.com/accounts/SetSID', list)).toBeNull();
    expect(blockedEntryFor('https://mail.google.com/', list)).toBe('google.com');
  });
});

describe('session time maths', () => {
  it('starts with a valid length and list', () => {
    const s = startSession(T0, 25, ['youtube.com', 'junk']);
    expect(s).toEqual({ startedAt: T0, endsAt: T0 + 25 * MIN, plannedMinutes: 25, blocklist: ['youtube.com'] });
    expect(() => startSession(T0, 4, ['x.com'])).toThrow(/between 5 and 240/);
    expect(() => startSession(T0, 241, ['x.com'])).toThrow();
    expect(() => startSession(T0, 'abc', ['x.com'])).toThrow();
    expect(() => startSession(T0, 25, [])).toThrow(/at least one site/);
  });

  it('counts down, extends, and caps extensions', () => {
    const s = startSession(T0, 25, ['x.com']);
    expect(remainingMs(s, T0 + 7 * MIN)).toBe(18 * MIN);
    expect(remainingMs(s, T0 + 30 * MIN)).toBe(0);
    const longer = extendSession(s, 5, T0 + 10 * MIN);
    expect(longer.endsAt).toBe(T0 + 30 * MIN);
    expect(longer.plannedMinutes).toBe(25);
    const big = startSession(T0, 240, ['x.com']);
    let e = big;
    for (let i = 0; i < 100; i++) e = extendSession(e, 5, T0);
    expect(e.endsAt).toBe(T0 + MAX_REMAINING_MINUTES * MIN);
    expect(() => extendSession(s, 5, T0 + 25 * MIN)).toThrow(/already ended/);
  });

  it('counts focused minutes for early and on-time endings', () => {
    const s = startSession(T0, 25, ['x.com']);
    expect(focusedMinutes(s, T0 + 12.9 * MIN)).toBe(12);
    expect(focusedMinutes(s, T0 + 99 * MIN)).toBe(25);
    expect(focusedMinutes(s, T0 - MIN)).toBe(0);
  });

  it('survives a restart, or ends if its time passed meanwhile', () => {
    const s = startSession(T0, 25, ['x.com']);
    const saved = JSON.parse(JSON.stringify(s));
    expect(restoreSession(saved, T0 + 5 * MIN)).toEqual({ running: s, ended: null });
    expect(restoreSession(saved, T0 + 26 * MIN)).toEqual({ running: null, ended: s });
    for (const junk of [null, 'x', 42, {}, { startedAt: T0, endsAt: T0 - 1, blocklist: ['x.com'] }, { startedAt: T0, endsAt: T0 + MIN, blocklist: [] }, { startedAt: T0, endsAt: T0 + 48 * 60 * MIN, blocklist: ['x.com'] }]) {
      expect(restoreSession(junk, T0)).toEqual({ running: null, ended: null });
    }
  });

  it('keeps per-day stats, pruning old days', () => {
    let stats = {};
    stats = addFocusedMinutes(stats, '2026-11-28', 25);
    stats = addFocusedMinutes(stats, '2026-11-28', 50);
    expect(stats).toEqual({ '2026-11-28': 75 });
    for (let d = 1; d <= 70; d++) stats = addFocusedMinutes(stats, `2026-01-${String(d).padStart(2, '0')}`, 1);
    expect(Object.keys(stats).length).toBe(60);
    expect(stats).toHaveProperty('2026-11-28', 75);
  });

  it('formats labels', () => {
    expect(formatMinutes(45)).toBe('45 min');
    expect(formatMinutes(60)).toBe('1 h');
    expect(formatMinutes(75)).toBe('1 h 15 min');
    expect(formatClock(25 * MIN)).toBe('25:00');
    expect(formatClock(25 * MIN - 1)).toBe('25:00');
    expect(formatClock(64 * MIN + 9000)).toBe('1:04:09');
    expect(formatClock(-5)).toBe('00:00');
    expect(minutesLeftLabel(17.2 * MIN)).toBe('18 min left');
    expect(minutesLeftLabel(2000)).toBe('1 min left');
  });
});

describe('focus store (kv)', () => {
  function setup() {
    const { kv } = memoryDb();
    let t = T0;
    const clock = { now: () => t };
    return { kv, clock, store: createFocusStore(kv, clock), at: (ms: number) => (t = ms) };
  }

  it('uses the default blocklist until one is saved', () => {
    const { store } = setup();
    expect(store.blocklist()).toEqual(DEFAULT_BLOCKLIST);
    expect(store.setBlocklist(['Reddit.com', 'bad site'])).toEqual(['reddit.com']);
    expect(store.blocklist()).toEqual(['reddit.com']);
    expect(store.setBlocklist([])).toEqual([]);
    expect(store.blocklist()).toEqual([]);
    expect(() => store.setBlocklist('x.com')).toThrow();
  });

  it('runs a session that survives a restart and ends on time', () => {
    const { kv, store, at, clock } = setup();
    store.start(25, ['youtube.com']);
    expect(() => store.start(25, ['youtube.com'])).toThrow(/already running/);
    expect(kv.get(BLOCKLIST_KEY, null)).toEqual(['youtube.com']);
    at(T0 + 10 * MIN);
    store.extend();
    // "Restart": a new store over the same kv.
    const again = createFocusStore(kv, clock);
    expect(again.restore()).toBeNull();
    expect(again.current()?.endsAt).toBe(T0 + 30 * MIN);
    at(T0 + 29 * MIN);
    expect(again.expire()).toBeNull();
    at(T0 + 30 * MIN);
    expect(again.current()).toBeNull();
    const ended = again.expire();
    expect(ended).toMatchObject({ minutes: 30, completed: true });
    expect(kv.get(SESSION_KEY, null)).toBeNull();
    expect(again.state().todayMinutes).toBe(30);
    expect(again.expire()).toBeNull();
  });

  it('records a session that ended while Jape was closed', () => {
    const { kv, store, at, clock } = setup();
    store.start(50, ['x.com']);
    at(T0 + 3 * 60 * MIN);
    const again = createFocusStore(kv, clock);
    expect(again.restore()).toMatchObject({ minutes: 50, completed: true });
    expect(again.current()).toBeNull();
    expect(kv.get<Record<string, number>>(STATS_KEY, {})[dayKey(T0)]).toBe(50);
  });

  it('ends early, recording only the minutes focused', () => {
    const { store, at } = setup();
    store.start(25, ['x.com']);
    at(T0 + 9.5 * MIN);
    expect(store.end()).toMatchObject({ minutes: 9, completed: false });
    expect(store.end()).toBeNull();
    expect(() => store.extend()).toThrow(/No focus session/);
    expect(store.state()).toMatchObject({ session: null, todayMinutes: 9 });
  });
});

describe('block page', () => {
  it('escapes everything it shows', () => {
    expect(escapeHtml(`<script>alert("x")</script>&'\``)).toBe('&#60;script&#62;alert(&#34;x&#34;)&#60;/script&#62;&#38;&#39;&#96;');
    const html = buildBlockPage({ host: '<img src=x onerror=alert(1)>', minutesLeft: '"><b>' });
    expect(html).not.toContain('<img');
    expect(html).not.toContain('"><b>');
    expect(html).toContain('&#60;img src=x onerror=alert(1)&#62; is blocked during your focus session');
  });

  it('says what is blocked and for how long, with no scripts allowed', () => {
    const html = buildBlockPage({ host: 'youtube.com', minutesLeft: '18 min left' });
    expect(html).toContain('youtube.com is blocked during your focus session');
    expect(html).toContain('18 min left');
    expect(html).toContain("default-src 'none'");
    expect(html).not.toMatch(/<script/i);
  });

  it('builds a data: URL that is recognised as the block page', () => {
    const url = blockPageUrl({ host: 'youtube.com', minutesLeft: '5 min left' });
    expect(url.startsWith('data:text/html;charset=utf-8,')).toBe(true);
    expect(decodeURIComponent(url.slice(url.indexOf(',') + 1))).toContain('youtube.com is blocked');
    expect(isBlockPageUrl(url)).toBe(true);
    expect(isBlockPageUrl('data:text/html,<h1>hi</h1>')).toBe(false);
    expect(isBlockPageUrl('https://youtube.com/')).toBe(false);
  });
});
