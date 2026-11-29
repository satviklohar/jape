import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const electron = vi.hoisted(() => ({
  handlers: new Map<string, (e: unknown, ...a: unknown[]) => unknown>(),
  opened: [] as string[],
  shown: [] as string[],
  copied: [] as string[],
  notes: [] as { opts: { title: string; body: string }; shown: boolean; emit: (e: string) => void }[],
}));
vi.mock('electron', () => {
  class Notification {
    static isSupported = () => true;
    private listeners = new Map<string, () => void>();
    shown = false;
    constructor(public opts: { title: string; body: string }) {
      electron.notes.push(this as never);
    }
    on(e: string, fn: () => void) {
      this.listeners.set(e, fn);
    }
    emit(e: string) {
      this.listeners.get(e)?.();
    }
    show() {
      this.shown = true;
    }
  }
  return {
    ipcMain: { handle: (c: string, fn: (e: unknown, ...a: unknown[]) => unknown) => electron.handlers.set(c, fn), on: () => {} },
    shell: {
      openPath: async (p: string) => void electron.opened.push(p),
      showItemInFolder: (p: string) => electron.shown.push(p),
      trashItem: async () => {},
    },
    clipboard: { writeText: (t: string) => electron.copied.push(t) },
    net: { isOnline: () => true },
    app: { getFileIcon: async () => ({ isEmpty: () => false, toDataURL: () => 'data:image/png;base64,AA' }) },
    Notification,
  };
});

import { createDownloadManager } from '../src/downloads/download-manager';
import { HISTORY_KEY, cleanRecord, createDownloadHistory, prune } from '../src/downloads/download-history';
import { aggregate, createSpeedMeter, failureReason, timeLeft } from '../src/downloads/download-stats';
import type { KeyValueStore } from '../src/database/kv';
import { memoryDb } from './helpers';

class FakeItem extends EventEmitter {
  savePath = '';
  received = 0;
  state: 'progressing' | 'completed' | 'cancelled' | 'interrupted' = 'progressing';
  paused = false;
  resumable = true;
  log: string[] = [];
  constructor(
    private name: string,
    private url = 'https://files.example.com/big.zip',
    public total = 1000,
  ) {
    super();
  }
  getFilename = () => this.name;
  getMimeType = () => '';
  getURL = () => this.url;
  getURLChain = () => [this.url];
  setSavePath = (p: string) => void (this.savePath = p);
  getSavePath = () => this.savePath;
  getReceivedBytes = () => this.received;
  getTotalBytes = () => this.total;
  getState = () => this.state;
  isPaused = () => this.paused;
  canResume = () => this.resumable && (this.paused || this.state === 'interrupted');
  pause = () => {
    this.paused = true;
    this.log.push('pause');
    this.emit('updated', {}, 'progressing');
  };
  resume = () => {
    this.paused = false;
    if (this.state === 'interrupted') this.state = 'progressing';
    this.log.push('resume');
    this.emit('updated', {}, 'progressing');
  };
  cancel = () => {
    this.log.push('cancel');
    this.state = 'cancelled';
    this.emit('done', {}, 'cancelled');
  };
  progress(bytes: number) {
    this.received = bytes;
    this.emit('updated', {}, 'progressing');
  }
  interrupt() {
    this.state = 'interrupted';
    this.emit('updated', {}, 'interrupted');
  }
  fail() {
    this.state = 'interrupted';
    this.emit('done', {}, 'interrupted');
  }
  finish() {
    this.received = this.total;
    this.state = 'completed';
    this.emit('done', {}, 'completed');
  }
}

class FakeSession {
  asked: string[] = [];
  next: FakeItem | null = null;
  manager: ReturnType<typeof createDownloadManager> | null = null;
  partition = 'persist:jape';
  downloadURL(url: string) {
    this.asked.push(url);
    // Chromium answers with will-download, which main hands to track().
    const item = this.next ?? new FakeItem('big.zip', url);
    this.manager?.track(item as never, { session: this as never, partition: this.partition });
  }
}

let clock = 1_000_000;
function setUp(o: { kv?: KeyValueStore; focused?: boolean; files?: Set<string>; online?: boolean; sessionFor?: (p: string) => unknown; sessionAlive?: (s: unknown) => boolean; partitionUsable?: (p: string) => boolean } = {}) {
  electron.handlers.clear();
  const kv = o.kv ?? memoryDb().kv;
  const sent: [string, any][] = [];
  const ui = { send: (c: string, p: unknown) => sent.push([c, p]), startDrag: vi.fn() };
  const badges: string[] = [];
  const bars: number[] = [];
  const win = { isFocused: () => !!o.focused, isDestroyed: () => false, setProgressBar: (p: number) => bars.push(p) };
  const files = o.files ?? new Set<string>();
  const m = createDownloadManager({
    downloadsDir: () => '/Users/me/Downloads',
    ui: () => ui as never,
    quarantine: () => {},
    kv,
    window: () => win as never,
    dock: { setBadge: (t) => badges.push(t) },
    notify: true,
    now: () => clock,
    exists: (f) => files.has(f),
    sessionFor: o.sessionFor as never,
    sessionAlive: o.sessionAlive as never,
    partitionUsable: o.partitionUsable,
    environment: { online: () => o.online ?? true, writable: () => true, freeBytes: () => 50e9 },
  });
  const updates = () => sent.filter(([c]) => c === 'download').map(([, p]) => p);
  const last = (id = 1) => m.list().find((d) => d.id === id)!;
  return { m, kv, sent, ui, badges, bars, files, updates, last };
}

beforeEach(() => {
  clock = 1_000_000;
  electron.opened.length = 0;
  electron.shown.length = 0;
  electron.copied.length = 0;
  electron.notes.length = 0;
});

describe('speed and time left', () => {
  it('measures a steady speed and smooths sudden changes', () => {
    const meter = createSpeedMeter(2000);
    meter.sample(0, 0);
    for (let t = 1; t <= 10; t++) meter.sample(t * 1_000_000, t * 1000);
    expect(meter.speed).toBeCloseTo(1_000_000, -3);
    // One slow second barely moves it; it doesn't drop to the instant rate.
    meter.sample(10_100_000, 11_000);
    expect(meter.speed).toBeGreaterThan(600_000);
    expect(meter.speed).toBeLessThan(1_000_000);
    // Samples closer than 100 ms are ignored.
    const before = meter.speed;
    meter.sample(99_000_000, 11_050);
    expect(meter.speed).toBe(before);
    meter.reset();
    expect(meter.speed).toBe(0);
  });

  it('works out the seconds left, or null when unknown', () => {
    expect(timeLeft(20e6, 80e6, 2e6)).toBe(30);
    expect(timeLeft(79.5e6, 80e6, 1e6)).toBe(1);
    expect(timeLeft(10, 0, 1e6)).toBeNull(); // size unknown
    expect(timeLeft(10, 100, 0)).toBeNull(); // no speed yet
  });

  it('explains failures', () => {
    const base = { online: true, writable: true, freeBytes: 50e9, received: 10, total: 100 };
    expect(failureReason({ ...base, online: false })).toBe('No internet connection');
    expect(failureReason({ ...base, writable: false })).toMatch(/Can’t save/);
    expect(failureReason({ ...base, freeBytes: 20, total: 5e9 })).toBe('Disk full');
    expect(failureReason({ ...base, received: 0 })).toMatch(/server/);
    expect(failureReason(base)).toBe('Network error');
  });
});

describe('Dock badge and progress', () => {
  it('counts downloads still going and their overall progress', () => {
    expect(aggregate([])).toEqual({ active: 0, progress: -1 });
    expect(aggregate([{ state: 'completed', received: 5, total: 5 }])).toEqual({ active: 0, progress: -1 });
    expect(aggregate([
      { state: 'progressing', received: 25, total: 100 },
      { state: 'progressing', received: 75, total: 100 },
      { state: 'cancelled', received: 0, total: 900 },
    ])).toEqual({ active: 2, progress: 0.5 });
    expect(aggregate([{ state: 'progressing', received: 5, total: 0 }])).toEqual({ active: 1, progress: 2 }); // indeterminate
    expect(aggregate([{ state: 'progressing', received: 5, total: 0 }, { state: 'progressing', received: 10, total: 40 }]).progress).toBe(0.25);
  });

  it('shows the count on the Dock and the progress bar on the window, and clears both', () => {
    const { m, badges, bars } = setUp();
    const a = new FakeItem('a.zip', 'https://x.example/a', 100);
    const b = new FakeItem('b.zip', 'https://x.example/b', 100);
    m.track(a as never);
    m.track(b as never);
    expect(badges).toEqual(['1', '2']);
    clock += 1000;
    a.progress(50);
    clock += 1000;
    b.progress(50);
    expect(bars.at(-1)).toBe(0.5);
    a.finish();
    expect(badges.at(-1)).toBe('1');
    b.finish();
    expect(badges.at(-1)).toBe('');
    expect(bars.at(-1)).toBe(-1);
  });
});

describe('download states', () => {
  it('reports progress with a smoothed speed, size and time left', () => {
    const { m, last } = setUp();
    const item = new FakeItem('big.zip', 'https://files.example.com/big.zip', 80_000_000);
    m.track(item as never, { partition: 'persist:jape' });
    expect(item.savePath).toBe('/Users/me/Downloads/big.zip');
    expect(last()).toMatchObject({ id: 1, state: 'progressing', paused: false, live: true, received: 0, total: 80_000_000, host: 'files.example.com', partition: 'persist:jape' });
    for (let s = 1; s <= 5; s++) {
      clock += 1000;
      item.progress(s * 2_000_000);
    }
    const d = last();
    expect(d.speed).toBeGreaterThan(1_900_000);
    expect(d.speed).toBeLessThan(2_100_000);
    expect(d.eta).toBeGreaterThan(30);
    expect(d.eta).toBeLessThan(40);
  });

  it('pauses and resumes; paused downloads have no speed', () => {
    const { m, last } = setUp();
    const item = new FakeItem('big.zip');
    m.track(item as never);
    clock += 1000;
    item.progress(100);
    expect(m.action(1, 'pause')).toEqual({ ok: true });
    expect(item.paused).toBe(true);
    expect(last()).toMatchObject({ paused: true, speed: 0, eta: null, canResume: true });
    expect(m.action(1, 'pause')).toEqual({ ok: false }); // already paused
    expect(m.action(1, 'resume')).toEqual({ ok: true });
    expect(item.paused).toBe(false);
    expect(last().paused).toBe(false);
    expect(m.action(1, 'resume')).toEqual({ ok: false }); // not paused
  });

  it('never lets Resume or Retry start a download held for a decision', () => {
    const { m, last } = setUp();
    const item = new FakeItem('Setup.dmg', 'https://get.example.org/Setup.dmg');
    m.track(item as never);
    expect(item.log).toEqual(['pause']);
    expect(last()).toMatchObject({ awaitingDecision: true, canResume: false });
    expect(m.action(1, 'resume')).toEqual({ ok: false });
    expect(m.action(1, 'retry')).toEqual({ ok: false });
    expect(m.action(1, 'remove')).toEqual({ ok: false });
    expect(item.log).toEqual(['pause']);
    expect(m.decide(1, 'keep')).toEqual({ ok: true });
    expect(item.log).toEqual(['pause', 'resume']);
  });

  it('an interrupted download can be resumed where it stopped', () => {
    const { m, last } = setUp({ online: false });
    const item = new FakeItem('big.zip');
    m.track(item as never);
    item.progress(400);
    item.interrupt();
    expect(last()).toMatchObject({ state: 'interrupted', live: true, canResume: true, error: 'No internet connection' });
    expect(m.action(1, 'remove')).toEqual({ ok: false }); // still resumable: not removable yet
    expect(m.action(1, 'retry')).toEqual({ ok: true });
    expect(item.log).toContain('resume');
    expect(last()).toMatchObject({ state: 'progressing' });
    expect(last().error).toBeUndefined();
  });

  it('a failed download is retried in the same web session and keeps its place in the list', () => {
    const { m, last } = setUp();
    const ses = new FakeSession();
    ses.manager = m;
    const item = new FakeItem('big.zip', 'https://files.example.com/big.zip');
    m.track(item as never, { session: ses as never, partition: 'persist:jape' });
    m.track(new FakeItem('other.pdf', 'https://files.example.com/other.pdf') as never, { session: ses as never });
    item.progress(10);
    item.fail();
    expect(last()).toMatchObject({ state: 'interrupted', live: false, canResume: false, error: 'Network error' });
    expect(m.action(1, 'cancel')).toEqual({ ok: false }); // already over
    const again = new FakeItem('big.zip', 'https://files.example.com/big.zip');
    ses.next = again;
    clock += 5000;
    expect(m.action(1, 'retry')).toEqual({ ok: true });
    expect(ses.asked).toEqual(['https://files.example.com/big.zip']);
    expect(m.list().map((d) => d.id)).toEqual([2, 1]); // same entry, no duplicate
    expect(last()).toMatchObject({ state: 'progressing', live: true, startedAt: clock });
    // The old item's late events don't touch the new entry.
    item.emit('updated', {}, 'interrupted');
    expect(last().state).toBe('progressing');
    again.finish();
    expect(last()).toMatchObject({ state: 'completed', received: 1000 });
  });

  it('cancelled downloads can be retried too; data: and blob: links cannot', () => {
    const { m } = setUp();
    const ses = new FakeSession();
    ses.manager = m;
    const item = new FakeItem('big.zip');
    m.track(item as never, { session: ses as never });
    expect(m.action(1, 'cancel')).toEqual({ ok: true });
    expect(m.action(1, 'retry')).toEqual({ ok: true });
    expect(ses.asked).toHaveLength(1);
    const blob = new FakeItem('x.png', 'blob:https://app.example.com/1234');
    m.track(blob as never, { session: ses as never });
    blob.cancel();
    expect(m.action(2, 'retry')).toMatchObject({ ok: false, error: expect.stringMatching(/can’t be retried/) });
    expect(m.action(2, 'copy')).toEqual({ ok: true });
    expect(electron.copied).toEqual(['blob:https://app.example.com/1234']);
  });

  it('opens, shows in Finder, copies the link, removes from the list', () => {
    const { m, files, kv } = setUp();
    const item = new FakeItem('report.pdf', 'https://example.com/report.pdf');
    m.track(item as never);
    expect(m.action(1, 'open')).toEqual({ ok: false }); // not finished yet
    expect(m.action(1, 'remove')).toEqual({ ok: false }); // still downloading
    item.finish();
    files.add(item.savePath);
    expect(m.action(1, 'open')).toEqual({ ok: true });
    expect(electron.opened).toEqual(['/Users/me/Downloads/report.pdf']);
    m.action(1, 'show');
    expect(electron.shown).toEqual(['/Users/me/Downloads/report.pdf']);
    m.action(1, 'copy');
    expect(electron.copied).toEqual(['https://example.com/report.pdf']);
    expect(m.action(1, 'remove')).toEqual({ ok: true });
    expect(m.list()).toEqual([]);
    expect(kv.get(HISTORY_KEY, [])).toEqual([]);
    expect(files.has('/Users/me/Downloads/report.pdf')).toBe(true); // the file stays
    expect(m.action(1, 'open')).toEqual({ ok: false });
  });

  it('Clear list keeps downloads that are still going', () => {
    const { m } = setUp();
    const done = new FakeItem('a.zip', 'https://x.example/a');
    const going = new FakeItem('b.zip', 'https://x.example/b');
    const failed = new FakeItem('c.zip', 'https://x.example/c');
    for (const i of [done, going, failed]) m.track(i as never);
    done.finish();
    failed.fail();
    expect(m.clear().map((d) => d.id)).toEqual([2]);
  });

  it('drags a finished file out with its own icon', async () => {
    const { m, files, ui } = setUp();
    const item = new FakeItem('photo.jpg', 'https://x.example/photo.jpg');
    m.track(item as never);
    expect(await m.drag(1)).toBe(false);
    item.finish();
    files.add(item.savePath);
    expect(await m.icon(1)).toBe('data:image/png;base64,AA');
    expect(await m.drag(1)).toBe(true);
    expect(ui.startDrag).toHaveBeenCalledWith(expect.objectContaining({ file: '/Users/me/Downloads/photo.jpg' }));
  });
});

describe('download history', () => {
  it('survives a restart, keeps numbering, and marks files that are gone as deleted', () => {
    const { kv } = memoryDb();
    const files = new Set<string>();
    const first = setUp({ kv, files });
    const a = new FakeItem('a.zip', 'https://x.example/a.zip', 10);
    const b = new FakeItem('b.zip', 'https://x.example/b.zip', 10);
    first.m.track(a as never, { partition: 'persist:jape-id-work1234' });
    first.m.track(b as never);
    a.finish();
    b.finish();
    files.add(a.savePath);

    const second = setUp({ kv, files });
    const list = second.m.list();
    expect(list.map((d) => [d.id, d.filename, d.state, !!d.deleted, d.live])).toEqual([
      [2, 'b.zip', 'completed', true, false],
      [1, 'a.zip', 'completed', false, false],
    ]);
    expect(list[1]).toMatchObject({ url: 'https://x.example/a.zip', path: '/Users/me/Downloads/a.zip', total: 10, partition: 'persist:jape-id-work1234' });
    expect(typeof list[1].finishedAt).toBe('number');
    expect(second.m.action(2, 'open')).toEqual({ ok: false, error: 'deleted' });
    second.m.track(new FakeItem('c.zip') as never);
    expect(second.m.list()[0].id).toBe(3);
  });

  it('remembers a download that was cut off by quitting as unfinished', () => {
    const { kv } = memoryDb();
    setUp({ kv }).m.track(new FakeItem('half.iso') as never);
    const [d] = setUp({ kv }).m.list();
    expect(d).toMatchObject({ filename: 'half.iso', state: 'interrupted', live: false, error: expect.stringMatching(/closed/) });
  });

  it('retries a remembered download in its own identity', () => {
    const { kv } = memoryDb();
    const first = setUp({ kv });
    const item = new FakeItem('a.zip', 'https://x.example/a.zip');
    first.m.track(item as never, { partition: 'persist:jape-id-work1234' });
    item.fail();
    const ses = new FakeSession();
    const asked: string[] = [];
    const second = setUp({ kv, sessionFor: (p) => (asked.push(p), ses) });
    ses.manager = second.m;
    expect(second.m.action(1, 'retry')).toEqual({ ok: true });
    expect(asked).toEqual(['persist:jape-id-work1234']);
    expect(ses.asked).toEqual(['https://x.example/a.zip']);
    expect(second.m.list().map((d) => d.id)).toEqual([1]);
  });

  it("won't retry into an identity that has been deleted (its data was wiped)", () => {
    const { kv } = memoryDb();
    const first = setUp({ kv });
    const item = new FakeItem('a.zip', 'https://x.example/a.zip');
    first.m.track(item as never, { partition: 'persist:jape-id-gone1234' });
    item.fail();
    const asked: string[] = [];
    const second = setUp({ kv, sessionFor: (p) => (asked.push(p), new FakeSession()), partitionUsable: (p) => p !== 'persist:jape-id-gone1234' });
    expect(second.m.action(1, 'retry')).toMatchObject({ ok: false, error: expect.stringMatching(/identity .* deleted/) });
    expect(asked).toEqual([]);
  });

  it('keeps only the newest 200', () => {
    const records = Array.from({ length: 230 }, (_, i) => ({ id: i + 1 }));
    const kept = prune(records);
    expect(kept).toHaveLength(200);
    expect(kept[0].id).toBe(230);
    expect(kept.at(-1)!.id).toBe(31);

    const { kv } = memoryDb();
    const { m } = setUp({ kv });
    for (let i = 0; i < 205; i++) {
      const item = new FakeItem(`f${i}.txt`, `https://x.example/${i}`);
      m.track(item as never);
      item.finish();
    }
    const saved = kv.get<{ id: number }[]>(HISTORY_KEY, []);
    expect(saved).toHaveLength(200);
    expect(Math.min(...saved.map((r) => r.id))).toBe(6);
    expect(createDownloadHistory(kv).load()).toHaveLength(200);
  });

  it('ignores damaged records', () => {
    expect(cleanRecord(null)).toBeNull();
    expect(cleanRecord({ id: 1, filename: 'x', state: 'exploded' })).toBeNull();
    expect(cleanRecord({ id: 'nope', filename: 'x', state: 'completed' })).toBeNull();
    expect(cleanRecord({ id: 3, filename: 'x', state: 'completed', total: -5, url: 42 })).toMatchObject({ id: 3, total: 0, url: '' });
    const { kv } = memoryDb();
    kv.set(HISTORY_KEY, { not: 'a list' });
    expect(createDownloadHistory(kv).load()).toEqual([]);
  });
});

describe('private tabs', () => {
  it('lists their downloads while Jape runs but never saves them', () => {
    const { kv } = memoryDb();
    const { m } = setUp({ kv });
    const priv = new FakeItem('secret.pdf', 'https://x.example/secret.pdf');
    const normal = new FakeItem('public.pdf', 'https://x.example/public.pdf');
    m.track(priv as never, { private: true, partition: 'jape-private-abcdefgh1234' });
    m.track(normal as never);
    priv.finish();
    normal.finish();
    expect(m.list().map((d) => [d.filename, !!d.private])).toEqual([['public.pdf', false], ['secret.pdf', true]]);
    const saved = JSON.stringify(kv.get(HISTORY_KEY, []));
    expect(saved).toContain('public.pdf');
    expect(saved).not.toContain('secret');
    expect(setUp({ kv }).m.list().map((d) => d.filename)).toEqual(['public.pdf']);
  });

  it('can only be retried while the private window is open', () => {
    let alive = true;
    const { m } = setUp({ sessionAlive: () => alive });
    const ses = new FakeSession();
    ses.manager = m;
    const item = new FakeItem('x.zip');
    m.track(item as never, { session: ses as never, private: true, partition: 'jape-private-abcdefgh1234' });
    item.fail();
    alive = false;
    expect(m.action(1, 'retry')).toMatchObject({ ok: false, error: expect.stringMatching(/private window/) });
    expect(ses.asked).toEqual([]);
  });

  it('never names a private file in a notification', () => {
    const { m } = setUp({ focused: false });
    const item = new FakeItem('secret.pdf');
    m.track(item as never, { private: true });
    item.finish();
    expect(electron.notes[0].opts.body).not.toContain('secret');
  });
});

describe('notifications', () => {
  it('tells you when a download finishes while Jape is in the background; a click shows it in Finder', () => {
    const files = new Set<string>();
    const { m } = setUp({ focused: false, files });
    const item = new FakeItem('report.pdf');
    m.track(item as never);
    item.finish();
    files.add(item.savePath);
    expect(electron.notes).toHaveLength(1);
    expect(electron.notes[0]).toMatchObject({ shown: true, opts: { title: 'Download complete', body: 'report.pdf' } });
    electron.notes[0].emit('click');
    expect(electron.shown).toEqual(['/Users/me/Downloads/report.pdf']);
  });

  it('stays quiet while Jape is focused, and for files waiting for a decision', () => {
    const focused = setUp({ focused: true });
    const a = new FakeItem('a.pdf');
    focused.m.track(a as never);
    a.finish();
    const background = setUp({ focused: false });
    const held = new FakeItem('tiny.command');
    background.m.track(held as never);
    held.finish();
    expect(electron.notes).toHaveLength(0);
  });

  it('a failed download says why, and a click opens the downloads list', () => {
    const { m, sent } = setUp({ focused: false, online: false });
    const item = new FakeItem('big.zip');
    m.track(item as never);
    item.fail();
    expect(electron.notes[0].opts).toMatchObject({ title: 'Download failed', body: 'big.zip — No internet connection' });
    electron.notes[0].emit('click');
    expect(sent.some(([c, p]) => c === 'download:show' && p === 1)).toBe(true);
  });
});
