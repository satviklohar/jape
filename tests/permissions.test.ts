import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryDb } from './helpers';
import { isPermissionState, parseKind, partitionLabel } from '../src/security/permissions-kinds';
import { cleanOrigin, evaluateCheck, evaluateRequest, isSecureOrigin, originOf, registrableDomain, type EvaluateInput } from '../src/security/permissions-policy';
import { PERMISSIONS_KEY, createPermissionStore } from '../src/security/permissions-store';
import { PROMPT_TIMEOUT_MS, createPromptQueue } from '../src/security/permissions-prompts';
import { USE_CHROMIUM_VERDICT, createCertCache } from '../src/security/site-certs';
import { createSitePermissions } from '../src/security/permissions';

const PRIVATE = 'jape-private-abcdefgh12';
const IDENTITY = 'persist:jape-id-work1234';

const ask = (over: Partial<EvaluateInput> = {}) =>
  evaluateRequest({ permission: 'media', details: { isMainFrame: true, mediaTypes: ['video'] }, topUrl: 'https://meet.example.com/room', canPrompt: true, lookup: () => undefined, ...over });

// ---------------------------------------------------------------- policy
describe('permission policy', () => {
  it('allows harmless permissions without asking', () => {
    for (const permission of ['fullscreen', 'clipboard-sanitized-write', 'pointerLock', 'background-sync', 'screen-wake-lock'])
      expect(ask({ permission, details: { isMainFrame: true } })).toEqual({ action: 'allow' });
  });

  it('asks for camera and microphone separately, from mediaTypes', () => {
    expect(ask()).toEqual({ action: 'ask', origin: 'https://meet.example.com', kinds: ['camera'] });
    expect(ask({ details: { isMainFrame: true, mediaTypes: ['audio', 'video'] } })).toMatchObject({ action: 'ask', kinds: ['microphone', 'camera'] });
    // Only the part not yet allowed is asked about.
    expect(ask({ details: { isMainFrame: true, mediaTypes: ['audio', 'video'] }, lookup: (k) => (k === 'camera' ? 'allow' : undefined) })).toMatchObject({ kinds: ['microphone'] });
  });

  it('refuses media requests it cannot describe', () => {
    expect(ask({ details: { isMainFrame: true, mediaTypes: [] } }).action).toBe('deny');
    expect(ask({ details: { isMainFrame: true } }).action).toBe('deny');
  });

  it('asks for each powerful kind', () => {
    const cases: [string, string][] = [
      ['geolocation', 'location'],
      ['notifications', 'notifications'],
      ['midi', 'midi'],
      ['midiSysex', 'midi'],
      ['clipboard-read', 'clipboard'],
      ['idle-detection', 'idle'],
      ['window-management', 'windows'],
      ['keyboardLock', 'keyboard'],
      ['fileSystem', 'files'],
      ['local-network-access', 'localNetwork'],
    ];
    for (const [permission, kind] of cases) expect(ask({ permission, details: { isMainFrame: true } })).toMatchObject({ action: 'ask', kinds: [kind] });
  });

  it('lets tabs go straight to the screen picker (the consent), but keeps a saved Block', () => {
    expect(ask({ permission: 'display-capture', details: { isMainFrame: true } }).action).toBe('allow');
    expect(ask({ permission: 'display-capture', details: { isMainFrame: true }, lookup: () => 'block' }).action).toBe('deny');
    expect(ask({ permission: 'display-capture', details: { isMainFrame: true }, canPrompt: false }).action).toBe('deny');
  });

  it('refuses unknown and device permissions', () => {
    for (const permission of ['usb', 'serial', 'hid', 'sensors', 'payment-handler', 'unknown', 'top-level-storage-access', 'some-future-thing', 'nfc', 'vr'])
      expect(ask({ permission, details: { isMainFrame: true } }).action).toBe('deny');
  });

  it('asks to open another app per scheme, and never for dangerous schemes', () => {
    expect(ask({ permission: 'openExternal', details: { isMainFrame: true, externalURL: 'zoommtg://zoom.us/join?confno=1' } })).toMatchObject({ kinds: ['openExternal:zoommtg'] });
    for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'https://x.com', 'data:text/html,hi', 'nonsense', ''])
      expect(ask({ permission: 'openExternal', details: { isMainFrame: true, externalURL: url } }).action).toBe('deny');
  });

  it('works out the embedded site for storage access', () => {
    const v = ask({ permission: 'storage-access', details: { isMainFrame: false, requestingUrl: 'https://player.videos.example.co.uk/embed' }, topUrl: 'https://news.example.org/' });
    expect(v).toEqual({ action: 'ask', origin: 'https://news.example.org', kinds: ['storageAccess:example.co.uk'], embeddedOrigin: 'https://player.videos.example.co.uk' });
  });

  it('refuses powerful features on insecure pages, but not on localhost', () => {
    const insecure = ask({ topUrl: 'http://example.com/' });
    expect(insecure.action).toBe('deny');
    expect(insecure.action === 'deny' && insecure.reason).toMatch(/secure/);
    expect(ask({ permission: 'geolocation', details: { isMainFrame: true }, topUrl: 'http://example.com' }).action).toBe('deny');
    expect(ask({ topUrl: 'http://localhost:3000/' }).action).toBe('ask');
    expect(ask({ topUrl: 'http://127.0.0.1:8080/' }).action).toBe('ask');
    // An insecure embedded frame on a secure page is refused too.
    expect(ask({ details: { isMainFrame: false, requestingUrl: 'http://ads.example.net/', mediaTypes: ['video'] } }).action).toBe('deny');
    // Opening an app is not a "powerful feature": http pages may ask.
    expect(ask({ permission: 'openExternal', details: { isMainFrame: true, externalURL: 'mailto:a@b.c' }, topUrl: 'http://example.com' }).action).toBe('ask');
  });

  it('refuses pages without an identifiable web origin', () => {
    for (const topUrl of ['', 'about:blank', 'data:text/html,x', 'file:///Users/me/a.html', null])
      expect(ask({ topUrl }).action).toBe('deny');
    expect(ask({ details: { isMainFrame: false, requestingUrl: 'about:blank', mediaTypes: ['video'] } }).action).toBe('deny');
  });

  it('uses saved answers: blocked refuses, allowed grants, nowhere to ask refuses', () => {
    expect(ask({ lookup: () => 'block' }).action).toBe('deny');
    expect(ask({ lookup: () => 'allow' }).action).toBe('allow');
    expect(ask({ details: { isMainFrame: true, mediaTypes: ['audio', 'video'] }, lookup: (k) => (k === 'camera' ? 'block' : undefined) }).action).toBe('deny');
    expect(ask({ canPrompt: false }).action).toBe('deny');
    expect(ask({ canPrompt: false, lookup: () => 'allow' }).action).toBe('allow');
  });

  it('marks requests from embedded frames of other sites', () => {
    expect(ask({ details: { isMainFrame: false, requestingUrl: 'https://widget.other.com/x', mediaTypes: ['audio'] } })).toMatchObject({ embeddedOrigin: 'https://widget.other.com', origin: 'https://meet.example.com' });
  });

  it('answers checks from saved answers only', () => {
    const base = { topUrl: 'https://maps.example.com/', requestingOrigin: 'https://maps.example.com' };
    expect(evaluateCheck({ ...base, permission: 'geolocation', lookup: () => undefined })).toBe(false);
    expect(evaluateCheck({ ...base, permission: 'geolocation', lookup: () => 'allow' })).toBe(true);
    expect(evaluateCheck({ ...base, permission: 'media', mediaType: 'video', lookup: (k) => (k === 'camera' ? 'allow' : undefined) })).toBe(true);
    expect(evaluateCheck({ ...base, permission: 'media', mediaType: 'audio', lookup: (k) => (k === 'camera' ? 'allow' : undefined) })).toBe(false);
    expect(evaluateCheck({ ...base, permission: 'media', mediaType: 'unknown', lookup: () => 'allow' })).toBe(false);
    expect(evaluateCheck({ ...base, permission: 'fullscreen', lookup: () => undefined })).toBe(true);
    expect(evaluateCheck({ ...base, permission: 'usb', lookup: () => 'allow' })).toBe(false);
    expect(evaluateCheck({ ...base, permission: 'openExternal', lookup: () => 'allow' })).toBe(false);
    expect(evaluateCheck({ topUrl: 'http://maps.example.com/', requestingOrigin: 'http://maps.example.com', permission: 'geolocation', lookup: () => 'allow' })).toBe(false);
    // Service worker checks come without a page.
    expect(evaluateCheck({ topUrl: null, requestingOrigin: 'https://chat.example.com', permission: 'notifications', lookup: () => 'allow' })).toBe(true);
  });

  it('origin helpers', () => {
    expect(originOf('https://Example.com:443/a?b')).toBe('https://example.com');
    expect(originOf('ftp://x')).toBeNull();
    expect(cleanOrigin('https://example.com')).toBe('https://example.com');
    expect(cleanOrigin('https://example.com/')).toBeNull();
    expect(cleanOrigin('https://example.com/path')).toBeNull();
    expect(cleanOrigin('javascript:alert(1)')).toBeNull();
    expect(cleanOrigin(42)).toBeNull();
    expect(isSecureOrigin('http://foo.localhost:5173')).toBe(true);
    expect(isSecureOrigin('http://[::1]:8000')).toBe(true);
    expect(isSecureOrigin('http://192.168.1.4')).toBe(false);
    expect(registrableDomain('www.bbc.co.uk')).toBe('bbc.co.uk');
    expect(registrableDomain('alice.github.io')).toBe('alice.github.io');
    expect(registrableDomain('127.0.0.1')).toBe('127.0.0.1');
    expect(registrableDomain('localhost')).toBe('localhost');
  });

  it('validates kinds and states', () => {
    expect(parseKind('camera')).toEqual({ base: 'camera', qualifier: null });
    expect(parseKind('openExternal:zoommtg')).toEqual({ base: 'openExternal', qualifier: 'zoommtg' });
    for (const bad of ['camera:x', 'openExternal', 'openExternal:Bad Scheme', 'storageAccess:', 'storageAccess:a/b', '__proto__', 'usb', 42, null])
      expect(parseKind(bad)).toBeNull();
    expect(isPermissionState('ask')).toBe(true);
    expect(isPermissionState('maybe')).toBe(false);
    expect(partitionLabel('persist:jape').label).toBe('Personal');
    expect(partitionLabel(IDENTITY).type).toBe('identity');
    expect(partitionLabel(PRIVATE).type).toBe('private');
  });
});

// ---------------------------------------------------------------- storage
describe('permission store', () => {
  it('saves per identity partition and origin', () => {
    const { kv } = memoryDb();
    const store = createPermissionStore(kv);
    expect(store.set('persist:jape', 'https://a.com', 'camera', 'allow')).toBe(true);
    expect(store.set(IDENTITY, 'https://a.com', 'camera', 'block')).toBe(true);
    expect(store.get('persist:jape', 'https://a.com', 'camera')).toBe('allow');
    expect(store.get(IDENTITY, 'https://a.com', 'camera')).toBe('block');
    expect(store.get('persist:jape', 'https://b.com', 'camera')).toBeUndefined();
    // Survives a restart.
    const again = createPermissionStore(kv);
    expect(again.get(IDENTITY, 'https://a.com', 'camera')).toBe('block');
    expect(again.list()).toHaveLength(2);
  });

  it('keeps private-window answers in memory only', () => {
    const { kv } = memoryDb();
    const store = createPermissionStore(kv);
    store.set(PRIVATE, 'https://a.com', 'location', 'allow');
    expect(store.get(PRIVATE, 'https://a.com', 'location')).toBe('allow');
    expect(JSON.stringify(kv.get(PERMISSIONS_KEY, null))).not.toContain('private');
    expect(createPermissionStore(kv).get(PRIVATE, 'https://a.com', 'location')).toBeUndefined();
    store.dropPartition(PRIVATE);
    expect(store.get(PRIVATE, 'https://a.com', 'location')).toBeUndefined();
  });

  it('"ask" forgets, reset removes a site or everything', () => {
    const { kv } = memoryDb();
    const store = createPermissionStore(kv);
    store.set('persist:jape', 'https://a.com', 'camera', 'allow');
    store.set('persist:jape', 'https://a.com', 'microphone', 'allow');
    store.set('persist:jape', 'https://a.com', 'camera', 'ask');
    expect(store.site('persist:jape', 'https://a.com')).toEqual({ microphone: 'allow' });
    store.resetSite('persist:jape', 'https://a.com');
    expect(store.list()).toEqual([]);
    store.set('persist:jape', 'https://b.com', 'notifications', 'block');
    store.set(PRIVATE, 'https://b.com', 'notifications', 'block');
    store.resetAll();
    expect(store.list()).toEqual([]);
    expect(createPermissionStore(kv).list()).toEqual([]);
  });

  it('rejects invalid input and never remembers "allow" for screen sharing or files', () => {
    const { kv } = memoryDb();
    const store = createPermissionStore(kv);
    expect(store.set('persist:other', 'https://a.com', 'camera', 'allow')).toBe(false);
    expect(store.set('persist:jape', 'https://a.com/x', 'camera', 'allow')).toBe(false);
    expect(store.set('persist:jape', 'file:///x', 'camera', 'allow')).toBe(false);
    expect(store.set('persist:jape', 'https://a.com', 'usb', 'allow')).toBe(false);
    expect(store.set('persist:jape', 'https://a.com', 'camera', 'yes' as never)).toBe(false);
    expect(store.set('persist:jape', 'https://a.com', 'screen', 'allow')).toBe(false);
    expect(store.set('persist:jape', 'https://a.com', 'screen', 'block')).toBe(true);
    expect(store.list().map((s) => s.decisions)).toEqual([{ screen: 'block' }]);
  });

  it('ignores junk in the database', () => {
    const { kv } = memoryDb();
    kv.set(PERMISSIONS_KEY, {
      v: 1,
      sites: {
        'persist:jape': { 'https://ok.com': { d: { camera: 'allow', usb: 'allow', screen: 'allow', mic: 'allow', microphone: 'sure' }, t: 5 }, 'javascript:x': { d: { camera: 'allow' }, t: 1 } },
        'persist:evil': { 'https://ok.com': { d: { camera: 'allow' }, t: 1 } },
        [PRIVATE]: { 'https://ok.com': { d: { camera: 'allow' }, t: 1 } },
      },
    });
    const store = createPermissionStore(kv);
    expect(store.list()).toEqual([{ partition: 'persist:jape', origin: 'https://ok.com', isPrivate: false, decisions: { camera: 'allow' }, updatedAt: 5 }]);
    kv.set(PERMISSIONS_KEY, 'garbage');
    expect(createPermissionStore(kv).list()).toEqual([]);
  });
});

// ---------------------------------------------------------------- prompt queue
describe('prompt queue', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const req = (over = {}) => ({ origin: 'https://a.com', kinds: ['camera'], partition: 'persist:jape', isPrivate: false, wcId: 7, ...over });

  it('sends the request to the UI and resolves with the answer', async () => {
    const sent: [string, any][] = [];
    const q = createPromptQueue({ send: (c, p) => (sent.push([c, p]), true) });
    const result = q.request(req());
    expect(sent[0][0]).toBe('sec:permissionRequest');
    const { id, expiresAt } = sent[0][1];
    expect(expiresAt).toBe(Date.now() + PROMPT_TIMEOUT_MS);
    expect(q.pending()).toHaveLength(1);
    expect(q.answer('nope', 'allow', true)).toBe(false);
    expect(q.answer(id, 'maybe', true)).toBe(false);
    expect(q.answer(id, 'allow', true)).toBe(true);
    await expect(result).resolves.toEqual({ decision: 'allow', remember: true, end: 'answered' });
    expect(sent[1]).toEqual(['sec:permissionResolved', { id, decision: 'allow', end: 'answered' }]);
    expect(q.answer(id, 'allow', true)).toBe(false); // only once
    expect(q.pending()).toEqual([]);
  });

  it('only treats remember === true as remembering', async () => {
    const sent: any[] = [];
    const q = createPromptQueue({ send: (_c, p) => (sent.push(p), true) });
    const r = q.request(req());
    q.answer(sent[0].id, 'block', 'yes');
    await expect(r).resolves.toMatchObject({ decision: 'block', remember: false });
  });

  it('refuses after the timeout', async () => {
    const q = createPromptQueue({ send: () => true });
    const r = q.request(req());
    vi.advanceTimersByTime(PROMPT_TIMEOUT_MS + 1);
    await expect(r).resolves.toEqual({ decision: 'block', remember: false, end: 'timeout' });
    expect(q.pending()).toEqual([]);
  });

  it('refuses when the page goes away, and when no UI is there', async () => {
    const q = createPromptQueue({ send: () => true });
    const a = q.request(req());
    const b = q.request(req({ wcId: 8 }));
    q.cancelFor(7);
    await expect(a).resolves.toMatchObject({ decision: 'block', end: 'cancelled' });
    expect(q.pending().map((p) => p.wcId)).toEqual([8]);
    void b;
    const none = createPromptQueue({ send: () => false });
    await expect(none.request(req())).resolves.toMatchObject({ decision: 'block', end: 'no-ui' });
  });

  it('queues different requests, merges identical ones, and caps a page', async () => {
    const sent: any[] = [];
    const q = createPromptQueue({ send: (c, p) => (c === 'sec:permissionRequest' && sent.push(p), true) });
    const one = q.request(req());
    const same = q.request(req());
    q.request(req({ kinds: ['microphone'] }));
    expect(sent).toHaveLength(2);
    q.answer(sent[0].id, 'allow', false);
    await expect(one).resolves.toMatchObject({ decision: 'allow' });
    await expect(same).resolves.toMatchObject({ decision: 'allow' });
    q.request(req({ kinds: ['location'] }));
    q.request(req({ kinds: ['notifications'] }));
    q.request(req({ kinds: ['midi'] }));
    await expect(q.request(req({ kinds: ['clipboard'] }))).resolves.toMatchObject({ end: 'overflow' });
  });
});

// ---------------------------------------------------------------- certificates
describe('certificate cache', () => {
  it('records what Chromium saw and always keeps its verdict', () => {
    const certs = createCertCache(() => 1000);
    const verify = certs.verifier('persist:jape');
    const cb = vi.fn();
    verify({ hostname: 'Example.com', errorCode: 0, verificationResult: 'net::OK', certificate: { subjectName: 'example.com', issuerName: 'R3', validStart: 1, validExpiry: 2, fingerprint: 'sha256/abc' } }, cb);
    expect(cb).toHaveBeenCalledWith(USE_CHROMIUM_VERDICT);
    expect(certs.get('persist:jape', 'example.com')).toEqual({ host: 'example.com', subjectName: 'example.com', issuerName: 'R3', validStart: 1, validExpiry: 2, fingerprint: 'sha256/abc', verified: true, verificationResult: 'net::OK', seenAt: 1000 });
    expect(certs.get(IDENTITY, 'example.com')).toBeNull();

    const bad = vi.fn();
    verify({ hostname: 'expired.example', errorCode: -201, verificationResult: 'net::ERR_CERT_DATE_INVALID', certificate: {} }, bad);
    expect(bad).toHaveBeenCalledWith(USE_CHROMIUM_VERDICT);
    expect(certs.get('persist:jape', 'expired.example')?.verified).toBe(false);

    const broken = vi.fn();
    verify(null as never, broken); // even nonsense keeps Chromium's verdict
    expect(broken).toHaveBeenCalledWith(USE_CHROMIUM_VERDICT);
    expect(certs.get('persist:jape', '<script>')).toBeNull();
    certs.dropPartition('persist:jape');
    expect(certs.get('persist:jape', 'example.com')).toBeNull();
  });

  it('keeps at most 500 hosts', () => {
    const certs = createCertCache();
    for (let i = 0; i < 520; i++) certs.record('persist:jape', { hostname: `h${i}.com`, errorCode: 0, certificate: {} });
    expect(certs.get('persist:jape', 'h0.com')).toBeNull();
    expect(certs.get('persist:jape', 'h519.com')).not.toBeNull();
  });
});

// ---------------------------------------------------------------- wiring (fake Electron objects)
function fakeSession() {
  const handlers: Record<string, any> = {};
  const events = new EventEmitter();
  const cookies = [
    { name: 'sid', domain: '.example.com', path: '/', secure: true },
    { name: 'pref', domain: 'www.example.com', path: '/app', secure: false },
  ];
  return {
    handlers,
    events,
    cookieJar: cookies,
    cleared: [] as unknown[],
    setPermissionRequestHandler: (fn: any) => (handlers.request = fn),
    setPermissionCheckHandler: (fn: any) => (handlers.check = fn),
    setDevicePermissionHandler: (fn: any) => (handlers.device = fn),
    setCertificateVerifyProc: (fn: any) => (handlers.verify = fn),
    on(name: string, fn: any) {
      events.on(name, fn);
      return this;
    },
    cookies: {
      get: vi.fn(async ({ domain }: { domain: string }) => cookies.filter((c) => c.domain.replace(/^\./, '').endsWith(domain))),
      remove: vi.fn(async () => {}),
      flushStore: vi.fn(async () => {}),
    },
    clearStorageData: vi.fn(async function (this: any, o: unknown) {
      return o;
    }),
  };
}

function fakeWc(id: number, url: string, type = 'webview') {
  const em = new EventEmitter() as EventEmitter & Record<string, any>;
  let current = url;
  let destroyed = false;
  em.id = id;
  em.getURL = () => current;
  em.getType = () => type;
  em.isDestroyed = () => destroyed;
  em.navigate = (next: string) => {
    em.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: next });
    current = next;
    em.emit('did-navigate', {}, next);
  };
  em.destroy = () => {
    destroyed = true;
    em.emit('destroyed');
  };
  return em;
}

function setup() {
  const { kv } = memoryDb();
  const sent: [string, any][] = [];
  const ui = { isDestroyed: () => false, send: (c: string, p: any) => sent.push([c, p]) };
  const sessionsByPartition = new Map<string, any>();
  const sessions = {
    get: (p: string) => sessionsByPartition.get(p),
    all: () => [...sessionsByPartition.values()],
    onSession: () => {},
  };
  const sp = createSitePermissions({ kv, sessions: sessions as never, ui: () => ui as never });
  const handlers: Record<string, (...a: any[]) => any> = {};
  sp.registerIpc({ handle: (c: string, fn: any) => (handlers[c] = fn), listen: () => {} });
  const add = (partition: string) => {
    const ses = fakeSession();
    sessionsByPartition.set(partition, ses);
    sp.installOnSession(ses as never, { partition, isPrivate: partition.startsWith('jape-private-') });
    return ses;
  };
  const requests = () => sent.filter(([c]) => c === 'sec:permissionRequest').map(([, p]) => p);
  return { kv, sp, sent, requests, handlers, add, sessionsByPartition };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('site permissions wiring', () => {
  it('asks, remembers per identity, and answers checks from what was saved', async () => {
    const { add, requests, handlers } = setup();
    const ses = add('persist:jape');
    const work = add(IDENTITY);
    const wc = fakeWc(1, 'https://meet.example.com/abc');
    const cb = vi.fn();
    ses.handlers.request(wc, 'media', cb, { isMainFrame: true, requestingUrl: 'https://meet.example.com/abc', mediaTypes: ['audio', 'video'] });
    expect(cb).not.toHaveBeenCalled();
    const [p] = requests();
    expect(p).toMatchObject({ origin: 'https://meet.example.com', kinds: ['microphone', 'camera'], partition: 'persist:jape', isPrivate: false, wcId: 1 });
    expect(handlers['sec:permissionAnswer'](p.id, 'allow', true)).toBe(true);
    await flush();
    expect(cb).toHaveBeenCalledWith(true);

    // Remembered for this identity: no new prompt, and checks say yes.
    const again = vi.fn();
    ses.handlers.request(wc, 'media', again, { isMainFrame: true, mediaTypes: ['video'] });
    expect(again).toHaveBeenCalledWith(true);
    expect(requests()).toHaveLength(1);
    expect(ses.handlers.check(wc, 'media', 'https://meet.example.com', { isMainFrame: true, mediaType: 'video' })).toBe(true);

    // Another identity knows nothing about it.
    const workWc = fakeWc(2, 'https://meet.example.com/abc');
    expect(work.handlers.check(workWc, 'media', 'https://meet.example.com', { isMainFrame: true, mediaType: 'video' })).toBe(false);
    work.handlers.request(workWc, 'media', vi.fn(), { isMainFrame: true, mediaTypes: ['video'] });
    expect(requests()).toHaveLength(2);

    expect(handlers['sec:permissionsSummary']()).toMatchObject({ sites: 1, sitesWithSensitiveAccess: 1, allowed: { camera: 1, microphone: 1 }, pending: 1 });
  });

  it('"this time only" lasts while the page stays on the site', async () => {
    const { add, requests, handlers } = setup();
    const ses = add('persist:jape');
    const wc = fakeWc(3, 'https://maps.example.com/');
    const cb = vi.fn();
    ses.handlers.request(wc, 'geolocation', cb, { isMainFrame: true });
    handlers['sec:permissionAnswer'](requests()[0].id, 'allow', false);
    await flush();
    expect(cb).toHaveBeenCalledWith(true);
    expect(handlers['sec:allSitePermissions']()).toEqual([]);
    expect(ses.handlers.check(wc, 'geolocation', 'https://maps.example.com', { isMainFrame: true })).toBe(true);
    wc.navigate('https://other.example.org/');
    wc.navigate('https://maps.example.com/');
    expect(ses.handlers.check(wc, 'geolocation', 'https://maps.example.com', { isMainFrame: true })).toBe(false);
  });

  it('refuses when the page navigates away or closes before an answer', async () => {
    const { add, requests, handlers, sent } = setup();
    const ses = add('persist:jape');
    const wc = fakeWc(4, 'https://a.example.com/');
    const cb = vi.fn();
    ses.handlers.request(wc, 'notifications', cb, { isMainFrame: true });
    wc.navigate('https://b.example.com/');
    await flush();
    expect(cb).toHaveBeenCalledWith(false);
    expect(sent.some(([c, p]) => c === 'sec:permissionResolved' && p.id === requests()[0].id)).toBe(true);

    const wc2 = fakeWc(5, 'https://a.example.com/');
    const cb2 = vi.fn();
    ses.handlers.request(wc2, 'notifications', cb2, { isMainFrame: true });
    wc2.destroy();
    await flush();
    expect(cb2).toHaveBeenCalledWith(false);
    expect(handlers['sec:permissionAnswer'](requests()[1].id, 'allow', true)).toBe(false);
  });

  it('refuses without prompting outside tabs, on insecure pages and for devices', () => {
    const { add, requests } = setup();
    const ses = add('persist:jape');
    const win = fakeWc(6, 'https://accounts.google.com/', 'window');
    const cb = vi.fn();
    ses.handlers.request(win, 'media', cb, { isMainFrame: true, mediaTypes: ['video'] });
    expect(cb).toHaveBeenCalledWith(false);
    const http = vi.fn();
    ses.handlers.request(fakeWc(7, 'http://example.com/'), 'geolocation', http, { isMainFrame: true });
    expect(http).toHaveBeenCalledWith(false);
    const usb = vi.fn();
    ses.handlers.request(fakeWc(8, 'https://example.com/'), 'usb', usb, { isMainFrame: true });
    expect(usb).toHaveBeenCalledWith(false);
    const full = vi.fn();
    ses.handlers.request(fakeWc(9, 'https://example.com/'), 'fullscreen', full, { isMainFrame: true });
    expect(full).toHaveBeenCalledWith(true);
    expect(requests()).toEqual([]);

    expect(ses.handlers.device({ deviceType: 'usb', origin: 'https://example.com' })).toBe(false);
    for (const [event, args] of [
      ['select-hid-device', [{}]],
      ['select-usb-device', [{}]],
      ['select-serial-port', [[], {}]],
    ] as const) {
      const preventDefault = vi.fn();
      const callback = vi.fn();
      ses.events.emit(event, { preventDefault }, ...args, callback);
      expect(preventDefault).toHaveBeenCalled();
      expect(callback).toHaveBeenCalledTimes(1);
      expect(callback.mock.calls[0][0] ?? '').toBe('');
    }
  });

  it('private windows: answers stay in memory and end with the window', async () => {
    const { add, requests, handlers, kv, sessionsByPartition } = setup();
    const ses = add(PRIVATE);
    const wc = fakeWc(10, 'https://chat.example.com/');
    const cb = vi.fn();
    ses.handlers.request(wc, 'notifications', cb, { isMainFrame: true });
    expect(requests()[0]).toMatchObject({ isPrivate: true, partition: PRIVATE });
    handlers['sec:permissionAnswer'](requests()[0].id, 'allow', true);
    await flush();
    expect(cb).toHaveBeenCalledWith(true);
    expect(kv.get(PERMISSIONS_KEY, null)).toBeNull();
    expect(handlers['sec:allSitePermissions']()).toHaveLength(1);
    sessionsByPartition.delete(PRIVATE); // the window closed
    expect(handlers['sec:allSitePermissions']()).toEqual([]);
  });

  it('a decision is not applied to a page that changed sites', async () => {
    const { add, requests, handlers } = setup();
    const ses = add('persist:jape');
    const wc = fakeWc(11, 'https://a.example.com/');
    const cb = vi.fn();
    ses.handlers.request(wc, 'clipboard-read', cb, { isMainFrame: true });
    const id = requests()[0].id;
    // Same-document navigation doesn't cancel; but if the URL changed site without our event, refuse.
    (wc as any).getURL = () => 'https://evil.example.net/';
    handlers['sec:permissionAnswer'](id, 'allow', false);
    await flush();
    expect(cb).toHaveBeenCalledWith(false);
  });

  it('Site information channels validate input and change answers', () => {
    const { add, handlers } = setup();
    add('persist:jape');
    expect(() => handlers['sec:sitePermissions']('persist:nope', 'https://a.com')).toThrow(/identity/);
    expect(() => handlers['sec:sitePermissions']('persist:jape', 'https://a.com/path')).toThrow();
    expect(() => handlers['sec:sitePermissions']('persist:jape', 'chrome://settings')).toThrow();
    expect(() => handlers['sec:setSitePermission']('persist:jape', 'https://a.com', 'usb', 'allow')).toThrow();
    expect(() => handlers['sec:setSitePermission']('persist:jape', 'https://a.com', 'camera', 'always')).toThrow();
    expect(() => handlers['sec:setSitePermission']('persist:jape', 'https://a.com', 'screen', 'allow')).toThrow();
    expect(() => handlers['sec:setSitePermission']('persist:jape', 'http://a.com', 'camera', 'allow')).toThrow(/secure/);

    const v = handlers['sec:setSitePermission']('persist:jape', 'https://a.com', 'camera', 'block');
    expect(v.rows.find((r: any) => r.kind === 'camera')).toEqual({ kind: 'camera', state: 'block', available: true });
    expect(v.secure).toBe(true);
    const insecure = handlers['sec:sitePermissions']('persist:jape', 'http://a.com');
    expect(insecure.rows.find((r: any) => r.kind === 'camera').available).toBe(false);
    expect(handlers['sec:resetSitePermissions']('persist:jape', 'https://a.com').rows.every((r: any) => r.state === 'ask')).toBe(true);
    handlers['sec:setSitePermission']('persist:jape', 'https://a.com', 'openExternal:zoommtg', 'allow');
    expect(handlers['sec:sitePermissions']('persist:jape', 'https://a.com').rows.at(-1)).toEqual({ kind: 'openExternal:zoommtg', state: 'allow', available: true });
    expect(handlers['sec:resetAllPermissions']()).toEqual([]);
    expect(() => handlers['sec:siteCertificate']('a.com', 'persist:bad')).toThrow();
    expect(handlers['sec:siteCertificate']('a.com')).toBeNull();
  });

  it('counts and clears cookies and site data for the registrable domain', async () => {
    const { add, handlers } = setup();
    const ses = add('persist:jape');
    await expect(handlers['sec:siteData']('persist:jape', 'https://www.example.com')).resolves.toEqual({ site: 'example.com', cookies: 2, available: true });
    const res = await handlers['sec:clearSiteData']('persist:jape', 'https://www.example.com');
    expect(res).toEqual({ site: 'example.com', removed: 2 });
    expect(ses.cookies.remove).toHaveBeenCalledWith('https://example.com/', 'sid');
    expect(ses.cookies.remove).toHaveBeenCalledWith('http://www.example.com/app', 'pref');
    const origins = ses.clearStorageData.mock.calls.map((c: any[]) => c[0].origin);
    expect(origins).toEqual(['https://www.example.com', 'https://example.com']);
    await expect(handlers['sec:siteData'](PRIVATE, 'https://example.com')).resolves.toMatchObject({ available: false });
    await expect(handlers['sec:clearSiteData'](PRIVATE, 'https://example.com')).rejects.toThrow(/ended/);
  });

  it('keeps Chromium\'s certificate verdict for every session', () => {
    const { add, handlers } = setup();
    const ses = add(IDENTITY);
    const cb = vi.fn();
    ses.handlers.verify({ hostname: 'bank.example', errorCode: 0, verificationResult: 'net::OK', certificate: { subjectName: 'bank.example', issuerName: 'CA', validStart: 1, validExpiry: 2, fingerprint: 'f' } }, cb);
    expect(cb).toHaveBeenCalledWith(-3);
    expect(handlers['sec:siteCertificate']('bank.example', IDENTITY)).toMatchObject({ issuerName: 'CA', verified: true });
    expect(handlers['sec:siteCertificate']('bank.example')).toBeNull();
  });
});
