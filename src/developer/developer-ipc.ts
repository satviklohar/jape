import { session, type Session } from 'electron';
import type { UiIpc } from '../core/ui-ipc';
import type { KeyValueStore } from '../database/kv';
import { secretsCipher } from '../security/secrets';
import { createDeveloperStore } from './developer-store';
import { createSender } from './sender';

// API Playground requests go through their own in-memory session: Chromium's network stack (no
// CORS), but without the browser's cookies, cache or ad blocker. Cookies set by APIs live until
// Jape quits, like a fresh incognito profile.
const PARTITION = 'jape-developer';

/** Main-process side of the Developer workspace (channels dev:*). */
export function registerDeveloperIpc(ipc: UiIpc, deps: { kv: KeyValueStore }): void {
  const store = createDeveloperStore(deps.kv, secretsCipher);
  let devSession: Session | null = null;
  const sender = createSender((url, init) => {
    devSession ??= session.fromPartition(PARTITION);
    return devSession.fetch(url, init);
  });

  ipc.handle('dev:state', () => store.state());
  ipc.handle('dev:saveCollections', (collections: unknown) => store.saveCollections(collections));
  ipc.handle('dev:saveEnvironments', (environments: unknown) => store.saveEnvironments(environments));
  ipc.handle('dev:addHistory', (entry: unknown) => store.addHistory(entry));
  ipc.handle('dev:clearHistory', () => store.clearHistory());
  ipc.handle('dev:saveSites', (sites: unknown) => store.saveSites(sites));
  ipc.handle('dev:send', (request: unknown) => sender.send(request));
  ipc.handle('dev:cancel', (id: unknown) => sender.cancel(id));
}
