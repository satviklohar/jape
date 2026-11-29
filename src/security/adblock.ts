import { ipcMain, type Session } from 'electron';
import fs from 'node:fs/promises';
import type { ElectronBlocker } from '@ghostery/adblocker-electron';

/**
 * Ad & tracker blocking with Ghostery's engine. The filter lists are downloaded once, then cached
 * in `cachePath`. `onBlocked` receives the webContents id of the page a request was blocked in.
 */
export function createAdblock(opts: { sessions: () => Session[]; cachePath: string; onBlocked: (webContentsId: number) => void }) {
  let blocker: ElectronBlocker | null = null;
  let wanted = false;
  let loading: Promise<void> | null = null;

  async function load(): Promise<void> {
    const { ElectronBlocker } = await import('@ghostery/adblocker-electron');
    blocker = await ElectronBlocker.fromPrebuiltAdsAndTracking(fetch, {
      path: opts.cachePath,
      read: fs.readFile,
      write: fs.writeFile,
    });
    blocker.on('request-blocked', (request) => {
      if (request.tabId) opts.onBlocked(request.tabId);
    });
  }

  async function setEnabled(enabled: boolean): Promise<void> {
    wanted = enabled;
    try {
      if (enabled && !blocker) await (loading ??= load());
      if (!blocker) return;
      // The setting may have changed while the lists were downloading.
      for (const ses of opts.sessions()) apply(ses);
    } catch (err) {
      loading = null;
      console.error('Ad blocker unavailable:', (err as Error).message);
    }
  }

  // Ghostery registers its cosmetic-filter IPC handlers globally every time it's enabled for a
  // session (which throws for the second session) and removes them when any session is disabled.
  // They don't depend on the session, so Jape keeps exactly one copy while any session is blocking.
  const COSMETIC_CHANNELS = ['@ghostery/adblocker/inject-cosmetic-filters', '@ghostery/adblocker/is-mutation-observer-enabled'];
  const dropCosmeticHandlers = () => COSMETIC_CHANNELS.forEach((c) => ipcMain.removeHandler(c));

  function apply(ses: Session): void {
    if (!blocker) return;
    const on = blocker.isBlockingEnabled(ses);
    if (wanted && !on) {
      dropCosmeticHandlers(); // enable() registers them again
      blocker.enableBlockingInSession(ses);
    }
    if (!wanted && on) {
      blocker.disableBlockingInSession(ses);
      if (opts.sessions().some((s) => blocker!.isBlockingEnabled(s))) {
        dropCosmeticHandlers();
        ipcMain.handle(COSMETIC_CHANNELS[0], blocker.onInjectCosmeticFilters);
        ipcMain.handle(COSMETIC_CHANNELS[1], blocker.onIsMutationObserverEnabled);
      }
    }
  }

  /** Brings a newly created session (identity, private window) in line with the setting. */
  const addSession = (ses: Session) => apply(ses);

  return { setEnabled, addSession };
}
