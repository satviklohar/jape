import { describe, expect, it } from 'vitest';
import { memoryDb } from './helpers';
import { scoreProtections } from '../src/renderer/security/score';
import { errorMessage, hostOf, isLocalHost, originOfUrl } from '../src/renderer/security/api';
import { kindText } from '../src/renderer/security/kinds';
import { BASE_KINDS, SETTABLE_KINDS, partitionLabel } from '../src/security/permissions-kinds';
import { createSitePermissions } from '../src/security/permissions';

const ALL_ON = { adblock: true, httpsOnly: true, blockThirdPartyCookies: true, globalPrivacyControl: true, safeBrowsing: true, downloadWarnings: true };
const sbReady = { data: { enabled: true, configured: true, source: 'saved' as const }, error: null, loading: false };

describe('protection score', () => {
  it('counts the six switchable protections', () => {
    expect(scoreProtections(ALL_ON, sbReady)).toMatchObject({ on: 6, total: 6 });
    expect(scoreProtections({ ...ALL_ON, adblock: false, globalPrivacyControl: false }, sbReady).on).toBe(4);
  });

  it('only counts Safe Browsing when it is configured and enabled', () => {
    expect(scoreProtections(ALL_ON, { data: { enabled: false, configured: false, source: null }, error: null, loading: false }).states.sb).toBe('setup');
    expect(scoreProtections(ALL_ON, { data: { enabled: false, configured: true, source: 'env' }, error: null, loading: false }).states.sb).toBe('off');
    expect(scoreProtections({ ...ALL_ON, safeBrowsing: false }, sbReady).states.sb).toBe('off');
    // The guard's channel isn't there: never claim it's on.
    const missing = scoreProtections(ALL_ON, { data: null, error: new Error('No handler'), loading: false });
    expect(missing.states.sb).toBe('unavailable');
    expect(missing.on).toBe(5);
    expect(scoreProtections(ALL_ON, { data: null, error: null, loading: true }).states.sb).toBe('loading');
  });

  it('treats anything but true as off', () => {
    expect(scoreProtections({ adblock: 'yes', httpsOnly: 1 }, sbReady).on).toBe(0);
  });
});

describe('UI wording', () => {
  it('has a label for every kind, and names the app or embedded site', () => {
    for (const kind of SETTABLE_KINDS) {
      const t = kindText(kind);
      expect(t.name).not.toBe(kind);
      expect(t.wants.length).toBeGreaterThan(5);
    }
    expect(BASE_KINDS.length).toBe(SETTABLE_KINDS.length + 2);
    expect(kindText('openExternal:zoommtg').wants).toBe('Open “zoommtg:” links in another app');
    expect(kindText('storageAccess:example.com').name).toContain('example.com');
    expect(kindText('camera').wants).toBe('Use your camera');
  });

  it('labels partitions without identity names', () => {
    expect(partitionLabel('persist:jape').label).toBe('Personal');
    expect(partitionLabel('persist:jape-id-abcd1234').label).toBe('Identity abcd');
    expect(partitionLabel('jape-private-abcd1234').label).toBe('Private window');
  });

  it('cleans IPC error messages and parses addresses', () => {
    expect(errorMessage(new Error("Error invoking remote method 'sec:setSitePermission': Error: Unknown permission."))).toBe('Unknown permission.');
    expect(errorMessage('plain')).toBe('plain');
    expect(hostOf('https://example.com:8443')).toBe('example.com:8443');
    expect(originOfUrl('https://a.example.com/x?y')).toBe('https://a.example.com');
    expect(originOfUrl('jape://settings')).toBeNull();
    expect(originOfUrl(undefined)).toBeNull();
    expect(isLocalHost('127.0.0.1')).toBe(true);
    expect(isLocalHost('app.localhost')).toBe(true);
    expect(isLocalHost('example.com')).toBe(false);
  });
});

describe('permissions summary for the overview', () => {
  function setup() {
    const { kv } = memoryDb();
    const live = new Map<string, object>();
    const sessions = { get: (p: string) => live.get(p), all: () => [...live.values()], onSession: () => {} };
    const sp = createSitePermissions({ kv, sessions: sessions as never, ui: () => null });
    const handlers: Record<string, (...a: any[]) => any> = {};
    sp.registerIpc({ handle: (c: string, fn: any) => (handlers[c] = fn), listen: () => {} });
    return { sp, handlers, live };
  }

  it('counts sites with sensitive access, per kind, and blocks', () => {
    const { handlers } = setup();
    expect(handlers['sec:permissionsSummary']()).toEqual({ sites: 0, sitesWithSensitiveAccess: 0, allowed: {}, blocked: 0, pending: 0 });
    handlers['sec:setSitePermission']('persist:jape', 'https://meet.example.com', 'camera', 'allow');
    handlers['sec:setSitePermission']('persist:jape', 'https://meet.example.com', 'microphone', 'allow');
    handlers['sec:setSitePermission']('persist:jape-id-abcd1234', 'https://meet.example.com', 'camera', 'allow');
    handlers['sec:setSitePermission']('persist:jape', 'https://news.example.com', 'notifications', 'block');
    handlers['sec:setSitePermission']('persist:jape', 'https://zoom.example.com', 'openExternal:zoommtg', 'allow');
    expect(handlers['sec:permissionsSummary']()).toEqual({
      sites: 4,
      sitesWithSensitiveAccess: 2, // opening an app isn't "sensitive access"; blocks aren't access
      allowed: { camera: 2, microphone: 1, openExternal: 1 },
      blocked: 1,
      pending: 0,
    });
    const list = handlers['sec:allSitePermissions']();
    expect(list).toHaveLength(4);
    expect(list.every((s: any) => typeof s.updatedAt === 'number')).toBe(true);
  });

  it('forgets private-window answers once that window has ended', () => {
    const { handlers, live } = setup();
    live.set('jape-private-abcd1234', {});
    // A private session's partition needs to be known to the module to count as live.
    handlers['sec:setSitePermission']('jape-private-abcd1234', 'https://chat.example.com', 'notifications', 'allow');
    expect(handlers['sec:permissionsSummary']().sites).toBe(0); // never installed → treated as ended
  });
});
