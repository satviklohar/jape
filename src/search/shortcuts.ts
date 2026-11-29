import type { UiIpc } from '../core/ui-ipc';
import type { KeyValueStore } from '../database/kv';
import { clip } from '../core/url';

// Custom search shortcuts ("jira 123" → your Jira search). Built-in ones live in src/ui/util.js;
// these are the user's own, stored in kv and validated here.

export interface SearchShortcut {
  key: string; // what you type before the query, e.g. "jira"
  name: string;
  url: string; // must contain %s where the query goes
}

export const MAX_SHORTCUTS = 30;
const KEY = /^@?[a-z0-9][a-z0-9-]{0,11}$/;

export function cleanShortcut(raw: unknown): SearchShortcut | null {
  const r = (raw ?? {}) as Record<string, unknown>;
  const key = String(r.key ?? '').trim().toLowerCase().replace(/^@/, '');
  const name = clip(r.name, 40).trim();
  const url = String(r.url ?? '').trim();
  if (!KEY.test(key) || !name || url.length > 1000 || !/^https?:\/\/[^\s]+$/i.test(url) || !url.includes('%s')) return null;
  return { key, name, url };
}

export function registerSearchShortcuts(ipc: UiIpc, deps: { kv: KeyValueStore }): void {
  const read = (): SearchShortcut[] =>
    (deps.kv.get<unknown[]>('search.shortcuts', []) ?? []).map(cleanShortcut).filter((s): s is SearchShortcut => !!s).slice(0, MAX_SHORTCUTS);
  ipc.handle('search:list', () => read());
  ipc.handle('search:save', (raw: unknown) => {
    const shortcut = cleanShortcut(raw);
    if (!shortcut) return { error: 'Use a short keyword (letters/numbers), a name, and an http(s) address containing %s where the search goes.' };
    const list = read().filter((s) => s.key !== shortcut.key);
    if (list.length >= MAX_SHORTCUTS) return { error: `You can have up to ${MAX_SHORTCUTS} shortcuts.` };
    const next = [...list, shortcut];
    deps.kv.set('search.shortcuts', next);
    return next;
  });
  ipc.handle('search:remove', (key: unknown) => {
    const next = read().filter((s) => s.key !== String(key ?? ''));
    deps.kv.set('search.shortcuts', next);
    return next;
  });
}
