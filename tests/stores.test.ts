import { describe, expect, it } from 'vitest';
import { createBookmarksStore } from '../src/bookmarks/bookmarks-store';
import { createHistoryStore } from '../src/history/history-store';
import { createSiteTimeStore, SITE_TIME_DAYS } from '../src/history/site-time-store';
import { createNotesStore } from '../src/notes/notes-store';
import { cleanSession, createSessionStore } from '../src/tabs/session-store';
import { memoryDb } from './helpers';

describe('bookmarks', () => {
  it('adds web URLs once, newest first, and removes', () => {
    const { db } = memoryDb();
    const b = createBookmarksStore(db);
    b.add({ url: 'https://a.com', title: 'A' }, 1);
    b.add({ url: 'https://b.com' }, 2);
    b.add({ url: 'https://a.com', title: 'dupe' }, 3);
    b.add({ url: 'javascript:void(0)' }, 4);
    expect(b.list().map((x) => [x.url, x.title])).toEqual([['https://b.com', 'https://b.com'], ['https://a.com', 'A']]);
    expect(b.remove('https://a.com')).toHaveLength(1);
  });
});

describe('history', () => {
  it('merges revisits within 30 minutes and records later ones', () => {
    const { db } = memoryDb();
    const h = createHistoryStore(db);
    h.visit({ url: 'https://a.com', title: '' }, 1000);
    h.visit({ url: 'https://a.com', title: 'Loaded title' }, 2000);
    expect(h.list()).toEqual([{ url: 'https://a.com', title: 'Loaded title', favicon: null, visitedAt: 1000 }]);
    h.visit({ url: 'https://a.com', title: 'Again' }, 1000 + 31 * 60 * 1000);
    expect(h.list()).toHaveLength(2);
    h.visit({ url: 'about:blank' });
    expect(h.list()).toHaveLength(2);
  });

  it('removes single entries and clears', () => {
    const { db } = memoryDb();
    const h = createHistoryStore(db);
    h.visit({ url: 'https://a.com' }, 1);
    h.visit({ url: 'https://b.com' }, 2);
    expect(h.remove(1).map((e) => e.url)).toEqual(['https://b.com']);
    h.clear();
    expect(h.list()).toEqual([]);
  });
});

describe('site time', () => {
  it('adds capped ticks per day and keeps only the last week', () => {
    const { db } = memoryDb();
    const t = createSiteTimeStore(db);
    const day = (n: number) => new Date(2026, 0, n, 12);
    t.tick('a.com', 10, day(1));
    expect(t.tick('a.com', 999, day(1))).toEqual({ 'a.com': 40 });
    for (let n = 2; n <= SITE_TIME_DAYS + 2; n++) t.tick('b.com', 5, day(n));
    expect(t.today(day(1))).toEqual({}); // pruned
    expect(t.today(day(SITE_TIME_DAYS + 2))).toEqual({ 'b.com': 5 });
  });
});

describe('notes', () => {
  it('saves per host and deletes empty notes', () => {
    const { db } = memoryDb();
    const n = createNotesStore(db);
    n.set('a.com', 'hello', 5);
    expect(n.all()).toEqual({ 'a.com': { text: 'hello', updatedAt: 5 } });
    n.set('a.com', '   ');
    expect(n.all()).toEqual({});
  });
});

describe('saved session', () => {
  it('keeps only web tabs and validates fields', () => {
    expect(cleanSession({ tabs: [{ url: 'https://a.com', title: 'A', pinned: 1 }, { url: 'chrome://x' }], active: '2' })).toEqual({
      tabs: [{ url: 'https://a.com', title: 'A', favicon: null, pinned: true, identity: 'default', space: 'default' }],
      active: 2,
    });
    expect(cleanSession({ tabs: 'nope' })).toBeNull();
    const { kv } = memoryDb();
    const s = createSessionStore(kv);
    s.save({ tabs: [{ url: 'https://a.com' }], active: 0 });
    expect(s.get()?.tabs).toHaveLength(1);
  });
});
