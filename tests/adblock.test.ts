import { beforeEach, describe, expect, it, vi } from 'vitest';

// Stand-ins for Electron's ipcMain and Ghostery's blocker, which behave like the real ones in the
// one way that matters here: ipcMain.handle throws if a channel already has a handler.
const { handlers, ipcMain } = vi.hoisted(() => {
  const handlers = new Map<string, unknown>();
  const ipcMain = {
    handle: (channel: string, fn: unknown) => {
      if (handlers.has(channel)) throw new Error(`Attempted to register a second handler for '${channel}'`);
      handlers.set(channel, fn);
    },
    removeHandler: (channel: string) => handlers.delete(channel),
  };
  return { handlers, ipcMain };
});
vi.mock('electron', () => ({ ipcMain }));
vi.mock('@ghostery/adblocker-electron', () => {
  class ElectronBlocker {
    enabled = new Set<object>();
    onInjectCosmeticFilters = async () => {};
    onIsMutationObserverEnabled = async () => true;
    static fromPrebuiltAdsAndTracking = async () => new ElectronBlocker();
    on() {}
    isBlockingEnabled = (s: object) => this.enabled.has(s);
    enableBlockingInSession(s: object) {
      this.enabled.add(s);
      ipcMain.handle('@ghostery/adblocker/inject-cosmetic-filters', this.onInjectCosmeticFilters);
      ipcMain.handle('@ghostery/adblocker/is-mutation-observer-enabled', this.onIsMutationObserverEnabled);
    }
    disableBlockingInSession(s: object) {
      this.enabled.delete(s);
      ipcMain.removeHandler('@ghostery/adblocker/inject-cosmetic-filters');
      ipcMain.removeHandler('@ghostery/adblocker/is-mutation-observer-enabled');
    }
  }
  return { ElectronBlocker };
});

const { createAdblock } = await import('../src/security/adblock');

describe('ad blocking across identities and private sessions', () => {
  beforeEach(() => handlers.clear());

  it('blocks in every session without double-registering the cosmetic handlers', async () => {
    const sessions: object[] = [{}];
    const adblock = createAdblock({ sessions: () => sessions as never, cachePath: '/tmp/x', onBlocked: () => {} });
    await adblock.setEnabled(true);
    sessions.push({}, {});
    expect(() => {
      adblock.addSession(sessions[1] as never);
      adblock.addSession(sessions[2] as never);
    }).not.toThrow();
    expect(handlers.size).toBe(2);
  });

  it('keeps the handlers while any session is still blocking', async () => {
    const sessions: object[] = [{}, {}];
    const adblock = createAdblock({ sessions: () => sessions as never, cachePath: '/tmp/x', onBlocked: () => {} });
    await adblock.setEnabled(true);
    await adblock.setEnabled(false);
    expect(handlers.size).toBe(0);
    await adblock.setEnabled(true);
    expect(handlers.size).toBe(2);
  });
});
