import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [] },
  app: { isPackaged: false, getName: () => 'Jape' },
  desktopCapturer: { getSources: vi.fn() },
  shell: { openExternal: vi.fn() },
  systemPreferences: { getMediaAccessStatus: () => 'granted' },
  webContents: { fromFrame: () => undefined },
}));

import { createPickQueue, filterSources, sourceKey, sourceKind, webOriginOf, PICK_TIMEOUT_MS, MAX_SOURCES, type RawSource } from '../src/media/screen-share-logic';
import { createScreenShare, toRawSource, type Capturer } from '../src/media/screen-share';

// ---------------------------------------------------------------- sources
describe('which sources the picker offers', () => {
  const raw = (id: string, name: string, extra: Partial<RawSource> = {}): RawSource => ({ id, name, thumbnail: 'data:image/jpeg;base64,AAAA', ...extra });

  it('recognises screen and window ids only', () => {
    expect(sourceKind('screen:69734272:0')).toBe('screen');
    expect(sourceKind('window:1234:0')).toBe('window');
    for (const bad of ['web-contents-media-stream://1:2', 'tab:1', 'window:1234', 'screen::0', '', null, 42, 'window:12 34:0']) expect(sourceKind(bad)).toBeNull();
    expect(sourceKey('window:1234:0')).toBe('window:1234');
  });

  it('never lists Jape’s own windows', () => {
    const list = filterSources([raw('window:10:0', 'Jape'), raw('window:11:0', 'Keynote — Deck'), raw('window:12:0', 'Google sign-in')], ['window:10:0', 'window:12:1', '']);
    expect(list.map((s) => s.id)).toEqual(['window:11:0']);
  });

  it('drops unknown ids, duplicates and untitled windows; screens come first', () => {
    const list = filterSources(
      [raw('window:1:0', 'Notes'), raw('bogus', 'x'), raw('window:2:0', '   '), raw('screen:5:0', 'Entire Screen'), raw('window:1:0', 'Notes again')],
      [],
    );
    expect(list.map((s) => [s.id, s.kind, s.name])).toEqual([
      ['screen:5:0', 'screen', 'Entire Screen'],
      ['window:1:0', 'window', 'Notes'],
    ]);
  });

  it('numbers screens that share a name, trims names, and only keeps image data URLs', () => {
    const list = filterSources(
      [
        raw('screen:1:0', 'Entire Screen'),
        raw('screen:2:0', 'Entire Screen', { thumbnail: 'https://evil.example/x.png' }),
        raw('window:3:0', '  Mail \n Inbox ', { appIcon: 'data:image/png;base64,BB' }),
        raw('screen:4:0', 'Entire Screen', { appIcon: 'data:image/png;base64,CC' }),
      ],
      [],
    );
    expect(list.map((s) => s.name)).toEqual(['Screen 1', 'Screen 2', 'Screen 3', 'Mail Inbox']);
    expect(list[1].thumbnail).toBeNull();
    expect(list[3].appIcon).toBe('data:image/png;base64,BB');
    expect('appIcon' in list[2]).toBe(false); // screens have no app icon
  });

  it('caps the list', () => {
    const many = Array.from({ length: MAX_SOURCES + 20 }, (_, i) => raw(`window:${i + 1}:0`, `W${i}`));
    expect(filterSources(many, [])).toHaveLength(MAX_SOURCES);
  });

  it('only treats http(s) pages as web origins', () => {
    expect(webOriginOf('https://meet.jit.si/room?x=1')).toBe('https://meet.jit.si');
    expect(webOriginOf('http://localhost:3000/')).toBe('http://localhost:3000');
    for (const bad of ['file:///etc/passwd', 'jape-ui://app/index.html', 'about:blank', 'data:text/html,x', '', null, 'not a url']) expect(webOriginOf(bad)).toBeNull();
  });

  it('turns desktopCapturer images into data URLs (empty ones become null)', () => {
    const img = (empty: boolean) => ({
      isEmpty: () => empty,
      toJPEG: () => Buffer.from('jpg'),
      resize: () => ({ toDataURL: () => 'data:image/png;base64,ICON' }),
    });
    const r = toRawSource({ id: 'window:1:0', name: 'A', thumbnail: img(false), appIcon: img(false) } as never);
    expect(r.thumbnail).toBe(`data:image/jpeg;base64,${Buffer.from('jpg').toString('base64')}`);
    expect(r.appIcon).toBe('data:image/png;base64,ICON');
    expect(toRawSource({ id: 'window:1:0', name: 'A', thumbnail: img(true), appIcon: null } as never)).toMatchObject({ thumbnail: null, appIcon: null });
  });
});

// ---------------------------------------------------------------- queue
describe('picker request queue', () => {
  let sent: [string, any][];
  let n: number;
  const make = (ok = true) => createPickQueue({ send: (c, p) => (sent.push([c, p]), ok), newId: () => `id${++n}`, now: () => 1000 });
  const input = (wcId = 7) => ({ origin: 'https://meet.jit.si', wcId, isPrivate: false, screenAccess: 'granted' as const, appName: 'Jape', platform: 'darwin', audioRequested: false });
  const SOURCES = [{ id: 'screen:1:0', name: 'Screen', kind: 'screen' as const, thumbnail: null }];

  beforeEach(() => {
    sent = [];
    n = 0;
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it('shows a loading picker, then its sources, and shares only an offered source', async () => {
    const q = make();
    const { id, result } = q.request(input());
    expect(sent[0]).toEqual(['media:pickRequest', expect.objectContaining({ id, loading: true, sources: [], expiresAt: 1000 + PICK_TIMEOUT_MS })]);
    expect(q.answer(id, 'screen:1:0')).toBe(false); // nothing offered yet
    q.update(id, { loading: false, sources: SOURCES });
    expect(sent[1][1]).toMatchObject({ id, loading: false, sources: SOURCES });
    expect(q.answer(id, 'window:99:0')).toBe(false); // never offered
    expect(q.answer(id, 42)).toBe(false);
    expect(q.answer('nope', 'screen:1:0')).toBe(false);
    expect(q.answer(id, 'screen:1:0')).toBe(true);
    await expect(result).resolves.toEqual({ source: SOURCES[0], end: 'shared' });
    expect(sent.at(-1)).toEqual(['media:pickResolved', { id, shared: true, end: 'shared' }]);
    expect(q.pending()).toEqual([]);
    expect(q.answer(id, 'screen:1:0')).toBe(false); // only once
  });

  it('refuses to share while macOS blocks screen recording', async () => {
    const q = make();
    const { id } = q.request(input());
    q.update(id, { loading: false, sources: SOURCES, screenAccess: 'denied' });
    expect(q.answer(id, 'screen:1:0')).toBe(false);
    expect(q.answer(id, null)).toBe(true);
  });

  it('cancels', async () => {
    const q = make();
    const { id, result } = q.request(input());
    expect(q.answer(id, null)).toBe(true);
    await expect(result).resolves.toEqual({ source: null, end: 'cancelled' });
  });

  it('gives up after the timeout', async () => {
    const q = make();
    const { id, result } = q.request(input());
    vi.advanceTimersByTime(PICK_TIMEOUT_MS);
    await expect(result).resolves.toEqual({ source: null, end: 'timeout' });
    expect(sent.at(-1)).toEqual(['media:pickResolved', { id, shared: false, end: 'timeout' }]);
  });

  it('ends a page’s requests when it goes away', async () => {
    const q = make();
    const a = q.request(input(7));
    const b = q.request(input(8));
    q.cancelFor(7);
    await expect(a.result).resolves.toMatchObject({ end: 'gone' });
    expect(q.pending().map((p) => p.id)).toEqual([b.id]);
  });

  it('allows one picker per page and refuses when the UI is missing', async () => {
    const q = make();
    q.request(input(7));
    await expect(q.request(input(7)).result).resolves.toMatchObject({ end: 'overflow' });
    await expect(make(false).request(input(9)).result).resolves.toMatchObject({ end: 'no-ui' });
  });

  it('hands out copies', () => {
    const q = make();
    const { id } = q.request(input());
    q.update(id, { loading: false, sources: SOURCES });
    q.pending()[0].sources[0].id = 'window:66:0';
    expect(q.answer(id, 'window:66:0')).toBe(false);
  });
});

// ---------------------------------------------------------------- end to end (fake Electron)
describe('display media requests', () => {
  const webSession = { name: 'web' };
  const uiSession = { name: 'ui' };

  function fakeWc(over: { type?: string; url?: string; session?: object; id?: number } = {}) {
    const wc = new EventEmitter() as EventEmitter & Record<string, any>;
    let destroyed = false;
    Object.assign(wc, {
      id: over.id ?? 5,
      session: over.session ?? webSession,
      getType: () => over.type ?? 'webview',
      getURL: () => over.url ?? 'https://meet.jit.si/room',
      isDestroyed: () => destroyed,
      destroy: () => {
        destroyed = true;
        wc.emit('destroyed');
      },
    });
    return wc;
  }
  const fakeFrame = (origin = 'https://meet.jit.si') => {
    let destroyed = false;
    return { origin, isDestroyed: () => destroyed, destroy: () => (destroyed = true) };
  };
  const img = { isEmpty: () => false, toJPEG: () => Buffer.from('x'), resize: () => ({ toDataURL: () => 'data:image/png;base64,I' }) };

  function setup(opts: { access?: string; wc?: ReturnType<typeof fakeWc> | null; platform?: string; ui?: boolean; getSources?: Capturer['getSources'] } = {}) {
    const sent: [string, any][] = [];
    const ui = { isDestroyed: () => false, send: (c: string, p: unknown) => sent.push([c, p]) };
    const handlers: Record<string, (...a: unknown[]) => unknown> = {};
    const ipc = { handle: (c: string, fn: (...a: unknown[]) => unknown) => (handlers[c] = fn), listen: () => {} };
    let access = opts.access ?? 'granted';
    const capturer = {
      getSources:
        opts.getSources ??
        vi.fn(async () => [
          { id: 'screen:1:0', name: 'Entire Screen', thumbnail: img, appIcon: null },
          { id: 'window:10:0', name: 'Jape', thumbnail: img, appIcon: img },
          { id: 'window:11:0', name: 'Keynote', thumbnail: img, appIcon: img },
        ]),
      ownWindowIds: () => ['window:10:0'],
      screenAccess: () => access as never,
      openScreenSettings: vi.fn(async () => {}),
    };
    const wc = opts.wc === undefined ? fakeWc() : opts.wc;
    const share = createScreenShare({
      sessions: { isWebSession: (s: object) => s === webSession } as never,
      ui: () => (opts.ui === false ? null : (ui as never)),
      capturer: capturer as never,
      fromFrame: () => (wc as never) ?? null,
      appName: () => 'Jape',
      platform: opts.platform ?? 'darwin',
      newId: () => 'req1',
    });
    share.registerIpc(ipc as never);
    const callback = vi.fn();
    const ask = (frame: object | null = fakeFrame(), over: object = {}) =>
      share.handleRequest({ frame, securityOrigin: 'https://meet.jit.si', videoRequested: true, audioRequested: false, userGesture: true, ...over } as never, callback, { isPrivate: false });
    return { sent, handlers, capturer, wc, share, callback, ask, setAccess: (a: string) => (access = a) };
  }
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const lastRequest = (sent: [string, any][]) => sent.filter(([c]) => c === 'media:pickRequest').at(-1)?.[1];

  it('lists screens and windows (not Jape’s), and shares the one picked', async () => {
    const t = setup();
    const done = t.ask();
    await flush();
    const req = lastRequest(t.sent);
    expect(req).toMatchObject({ id: 'req1', origin: 'https://meet.jit.si', wcId: 5, loading: false, screenAccess: 'granted' });
    expect(req.sources.map((s: any) => s.id)).toEqual(['screen:1:0', 'window:11:0']);
    expect(t.capturer.getSources).toHaveBeenCalledWith({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 200 }, fetchWindowIcons: true });
    expect(t.handlers['media:pending']()).toHaveLength(1);

    expect(t.handlers['media:pick']('req1', 'window:10:0')).toBe(false); // Jape's own window was never offered
    expect(t.handlers['media:pick']('req1', 'window:11:0')).toBe(true);
    await done;
    expect(t.callback).toHaveBeenCalledTimes(1);
    expect(t.callback).toHaveBeenCalledWith({ video: { id: 'window:11:0', name: 'Keynote' } });
  });

  it('denies when the user cancels', async () => {
    const t = setup();
    const done = t.ask();
    await flush();
    t.handlers['media:pick']('req1', null);
    await done;
    expect(t.callback).toHaveBeenCalledWith(null);
  });

  it('denies requests that don’t come from a web page tab', async () => {
    const cases = [
      { wc: fakeWc({ type: 'window' }) }, // Jape's UI or another window
      { wc: fakeWc({ session: uiSession }) }, // not one of the web sessions
      { wc: fakeWc({ url: 'file:///Users/me/a.html' }) },
      { wc: null },
    ];
    for (const c of cases) {
      const t = setup(c);
      await t.ask();
      expect(t.callback).toHaveBeenCalledWith(null);
      expect(t.sent).toEqual([]);
    }
    const noFrame = setup();
    await noFrame.ask(null);
    expect(noFrame.callback).toHaveBeenCalledWith(null);
    const deadFrame = setup();
    const f = fakeFrame();
    f.destroy();
    await deadFrame.ask(f);
    expect(deadFrame.callback).toHaveBeenCalledWith(null);
    const badOrigin = setup();
    await badOrigin.ask(fakeFrame('null'), { securityOrigin: 'chrome-extension://abc' });
    expect(badOrigin.callback).toHaveBeenCalledWith(null);
    const noUi = setup({ ui: false });
    await noUi.ask();
    expect(noUi.callback).toHaveBeenCalledWith(null);
  });

  it('notes an embedded frame that asked', async () => {
    const t = setup();
    t.ask(fakeFrame('https://embed.example'), { securityOrigin: 'https://embed.example' });
    await flush();
    expect(lastRequest(t.sent)).toMatchObject({ origin: 'https://meet.jit.si', embeddedOrigin: 'https://embed.example' });
  });

  it('denies when the page navigates away or closes', async () => {
    const t = setup();
    const done = t.ask();
    await flush();
    t.wc!.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true }); // same page: keeps waiting
    expect(t.handlers['media:pending']()).toHaveLength(1);
    t.wc!.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
    await done;
    expect(t.callback).toHaveBeenCalledWith(null);
    expect(t.sent.at(-1)).toEqual(['media:pickResolved', { id: 'req1', shared: false, end: 'gone' }]);

    const closed = setup();
    const done2 = closed.ask();
    await flush();
    closed.wc!.destroy();
    await done2;
    expect(closed.callback).toHaveBeenCalledWith(null);
  });

  it('times out after two minutes', async () => {
    vi.useFakeTimers();
    try {
      const t = setup();
      const done = t.ask();
      await vi.advanceTimersByTimeAsync(PICK_TIMEOUT_MS);
      await done;
      expect(t.callback).toHaveBeenCalledWith(null);
    } finally {
      vi.useRealTimers();
    }
  });

  it('explains macOS Screen Recording instead of listing when it is off', async () => {
    const t = setup({ access: 'denied' });
    t.ask();
    await flush();
    expect(t.capturer.getSources).not.toHaveBeenCalled();
    expect(lastRequest(t.sent)).toMatchObject({ loading: false, sources: [], screenAccess: 'denied', appName: 'Jape' });
    expect(t.handlers['media:pick']('req1', 'screen:1:0')).toBe(false);
    expect(await t.handlers['media:openScreenSettings']()).toBe(true);
    expect(t.capturer.openScreenSettings).toHaveBeenCalled();
    // Turned on in System Settings: Check again lists sources.
    t.setAccess('granted');
    expect(await t.handlers['media:refresh']('req1')).toBe(true);
    expect(lastRequest(t.sent).sources).toHaveLength(2);
  });

  it('asks macOS when undecided and hides sources if the user then refuses', async () => {
    const t = setup({ access: 'not-determined' });
    t.capturer.getSources = vi.fn(async () => {
      t.setAccess('denied');
      return [];
    });
    t.ask();
    await flush();
    expect(lastRequest(t.sent)).toMatchObject({ screenAccess: 'denied', sources: [] });
  });

  it('shows an error when sources can’t be listed, and refresh retries', async () => {
    let fail = true;
    const t = setup({
      getSources: async () => {
        if (fail) throw new Error('boom');
        return [{ id: 'screen:1:0', name: 'Entire Screen', thumbnail: img, appIcon: null }] as never;
      },
    });
    t.ask();
    await flush();
    expect(lastRequest(t.sent)).toMatchObject({ loading: false, error: 'Couldn’t list your screens and windows: boom' });
    fail = false;
    await t.handlers['media:refresh']('req1');
    expect(lastRequest(t.sent)).toMatchObject({ error: undefined, sources: [expect.objectContaining({ id: 'screen:1:0' })] });
    expect(await t.handlers['media:refresh']('other')).toBe(false);
  });

  it('only opens System Settings on macOS', async () => {
    const t = setup({ platform: 'linux' });
    expect(await t.handlers['media:openScreenSettings']()).toBe(false);
    expect(t.capturer.openScreenSettings).not.toHaveBeenCalled();
  });

  it('installs a handler on every web session', () => {
    const t = setup();
    const ses = { setDisplayMediaRequestHandler: vi.fn() };
    t.share.installOnSession(ses as never, { partition: 'persist:jape', isPrivate: false });
    expect(ses.setDisplayMediaRequestHandler).toHaveBeenCalledWith(expect.any(Function));
  });
});
