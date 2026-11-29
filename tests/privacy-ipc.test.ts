import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryDb } from './helpers';

// Electron stand-ins: app events, sessions by partition. No windows, no network.
const fake = vi.hoisted(() => {
  const makeSession = (persistent: boolean) => ({ persistent, cleared: 0, isPersistent() { return this.persistent; }, clearStorageData: async function () { this.cleared++; }, clearCache: async () => {}, clearAuthCache: async () => {} });
  return {
    makeSession,
    listeners: [] as ((e: { preventDefault(): void }) => void)[],
    quits: 0,
    partitions: new Map<string, ReturnType<typeof makeSession>>(),
  };
});
vi.mock('electron', () => ({
  app: {
    on: (_event: string, l: (e: { preventDefault(): void }) => void) => fake.listeners.push(l),
    quit: () => {
      let prevented = false;
      for (const l of fake.listeners) l({ preventDefault: () => (prevented = true) });
      if (!prevented) fake.quits++;
    },
  },
  session: {
    fromPartition: (p: string) => {
      if (!fake.partitions.has(p)) fake.partitions.set(p, fake.makeSession(p.startsWith('persist:')));
      return fake.partitions.get(p);
    },
  },
}));

import { app } from 'electron';
import { registerPrivacy } from '../src/security/privacy';
import { createSettingsStore } from '../src/settings/settings';
import { createHistoryStore } from '../src/history/history-store';
import { createSiteTimeStore } from '../src/history/site-time-store';

function setup() {
  const { db, kv } = memoryDb();
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const ipc = { handle: (c: string, fn: (...args: unknown[]) => unknown) => void handlers.set(c, fn), listen: () => {} };
  const transforms: ((d: any, h: Record<string, string>) => void)[] = [];
  const settings = createSettingsStore(kv);
  const history = createHistoryStore(db);
  const siteTime = createSiteTimeStore(db);
  const privateSes = fake.makeSession(false);
  const opened = [fake.partitions.get('persist:jape') ?? fake.makeSession(true), privateSes];
  const sessions = { all: () => opened } as any;
  registerPrivacy(ipc as any, { kv, sessions, settings, requestHeaders: { add: (t) => void transforms.push(t) }, history, siteTime });
  return { kv, handlers, transforms, settings, history, siteTime, privateSes };
}

beforeEach(() => {
  fake.listeners.length = 0;
  fake.quits = 0;
  fake.partitions.clear();
});

describe('registerPrivacy', () => {
  it('blocks third-party cookies, sends GPC by default and counts what it blocked', async () => {
    const { handlers, transforms } = setup();
    expect(transforms).toHaveLength(1);
    const headers: Record<string, string> = { Cookie: 'uid=1' };
    transforms[0]({ url: 'https://tracker.net/p', resourceType: 'image', webContents: { getURL: () => 'https://news.example.com/' } }, headers);
    expect(headers).toEqual({ 'Sec-GPC': '1' });
    expect(await handlers.get('sec:privacyStats')!()).toEqual({ thirdPartyCookiesBlocked: 1 });
  });

  it('follows the settings live', () => {
    const { transforms, settings } = setup();
    settings.update({ blockThirdPartyCookies: false, globalPrivacyControl: false });
    const headers: Record<string, string> = { Cookie: 'uid=1' };
    transforms[0]({ url: 'https://tracker.net/p', resourceType: 'image', webContents: { getURL: () => 'https://news.example.com/' } }, headers);
    expect(headers).toEqual({ Cookie: 'uid=1' });
  });

  it('clears history, Site Time and every saved identity on quit when asked to, then quits once', async () => {
    const { kv, settings, history, siteTime, privateSes } = setup();
    kv.set('identities', [{ id: 'default', name: 'Personal', color: 'gray' }, { id: 'work12345', name: 'Work', color: 'blue' }]);
    history.visit({ url: 'https://example.com/', title: 'Example' });
    siteTime.tick('example.com', 10);
    settings.update({ clearOnExit: true });

    app.quit();
    expect(fake.quits).toBe(0);
    await vi.waitFor(() => expect(fake.quits).toBe(1));
    expect(history.list()).toEqual([]);
    expect(siteTime.today()).toEqual({});
    expect(fake.partitions.get('persist:jape')!.cleared).toBe(1);
    expect(fake.partitions.get('persist:jape-id-work12345')!.cleared).toBe(1);
    expect(privateSes.cleared).toBe(0); // in memory only; Chromium drops it anyway
  });

  it('leaves everything alone when clear-on-exit is off', () => {
    const { history } = setup();
    history.visit({ url: 'https://example.com/', title: 'Example' });
    app.quit();
    expect(fake.quits).toBe(1);
    expect(history.list()).toHaveLength(1);
  });
});
