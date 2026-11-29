import type { UiIpc } from '../core/ui-ipc';
import type { KeyValueStore } from '../database/kv';
import { createIdentitiesStore, isIdentityId } from './identities';
import { identityPartition, isPrivatePartition } from './partitions';
import type { WebSessions } from './web-sessions';

/** Identities and private browsing (channels identities:* and private:*). */
export function registerIdentityIpc(ipc: UiIpc, deps: { kv: KeyValueStore; sessions: WebSessions; onDelete?: (partition: string) => void }): void {
  const identities = createIdentitiesStore(deps.kv);

  ipc.handle('identities:list', () => identities.list());
  ipc.handle('identities:save', (raw: unknown) => identities.save(raw));
  // Deleting an identity also deletes everything it stored: cookies, logins, cache, site data.
  ipc.handle('identities:delete', async (id: unknown) => {
    if (!isIdentityId(id) || id === 'default') return identities.list();
    const ses = deps.sessions.get(identityPartition(id));
    await ses.clearStorageData();
    await ses.clearCache();
    deps.onDelete?.(identityPartition(id)); // e.g. forget its site permissions
    return identities.remove(id);
  });

  // The last private tab closed: wipe the in-memory session right away rather than at quit.
  ipc.handle('private:end', async (partition: unknown) => {
    if (typeof partition !== 'string' || !isPrivatePartition(partition)) return;
    const ses = deps.sessions.get(partition);
    await ses.clearStorageData();
    await ses.clearCache();
    deps.sessions.drop(partition);
  });
}
