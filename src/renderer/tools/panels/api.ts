// Typed calls to the main-process Web panels handlers (src/panels/panels-ipc.ts). Each returns the
// whole updated list.
import { invoke } from '../../bridge';
import type { WebPanel } from '../../../panels/panels-logic';

export function errorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? 'Something went wrong.');
  return raw.replace(/^Error invoking remote method '[^']+':\s*/, '').replace(/^Error:\s*/, '');
}

async function call<T>(channel: string, ...args: unknown[]): Promise<T> {
  try {
    return await invoke<T>(channel, ...args);
  } catch (err) {
    throw new Error(errorMessage(err));
  }
}

export const panelsApi = {
  list: () => call<WebPanel[]>('panels:list'),
  add: (input: { name: string; url: string }) => call<WebPanel[]>('panels:add', input),
  update: (id: string, patch: { name?: string; url?: string }) => call<WebPanel[]>('panels:update', id, patch),
  remove: (id: string) => call<WebPanel[]>('panels:remove', id),
  reorder: (ids: string[]) => call<WebPanel[]>('panels:reorder', ids),
};
