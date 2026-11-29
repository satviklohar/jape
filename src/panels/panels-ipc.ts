import { randomUUID } from 'node:crypto';
import type { UiIpc } from '../core/ui-ipc';
import type { KeyValueStore } from '../database/kv';
import { addPanel, removePanel, reorderPanels, sanitizePanels, updatePanel, type WebPanel } from './panels-logic';

export const PANELS_KEY = 'panels.list';

/** The pinned web panels, stored in kv and validated on every change. */
export function createPanelsStore(kv: KeyValueStore, newId: () => string = randomUUID) {
  const list = (): WebPanel[] => sanitizePanels(kv.get<unknown>(PANELS_KEY, []));
  const save = (next: WebPanel[]) => {
    kv.set(PANELS_KEY, next);
    return next;
  };
  return {
    list,
    add: (input: unknown) => save(addPanel(list(), input, newId())),
    update: (id: unknown, patch: unknown) => save(updatePanel(list(), id, patch)),
    remove: (id: unknown) => save(removePanel(list(), id)),
    reorder: (ids: unknown) => save(reorderPanels(list(), ids)),
  };
}

/** Main-process side of Web panels (channels panels:*). Every call returns the full new list. */
export function registerPanelsIpc(ipc: UiIpc, deps: { kv: KeyValueStore }): void {
  const store = createPanelsStore(deps.kv);
  ipc.handle('panels:list', () => store.list());
  ipc.handle('panels:add', (input: unknown) => store.add(input));
  ipc.handle('panels:update', (id: unknown, patch: unknown) => store.update(id, patch));
  ipc.handle('panels:remove', (id: unknown) => store.remove(id));
  ipc.handle('panels:reorder', (ids: unknown) => store.reorder(ids));
}
