import type { KeyValueStore } from '../database/kv';
import { cleanFavicon, clip, isWebUrl } from '../core/url';
import { IDENTITY_COLORS, isIdentityId, type IdentityColor } from '../browser/identities';

export interface SavedTab {
  url: string;
  title: string;
  favicon: string | null;
  pinned: boolean;
  identity: string;
  space: string;
}
export interface SavedSession {
  tabs: SavedTab[];
  active: number;
}

/** A space: its own set of tabs ("Work", "Personal"…), optionally tied to an identity. */
export interface Space {
  id: string;
  name: string;
  color: IdentityColor;
  identity: string | null; // new tabs in this space open as this identity (null: the identity picker's choice)
}
export interface SavedSpaces {
  spaces: Space[]; // in the order they appear in the sidebar
  active: string;
}

const MAX_TABS = 100;
export const MAX_SPACES = 12;
export const DEFAULT_SPACE: Space = { id: 'default', name: 'Personal', color: 'gray', identity: null };
// Space ids look like identity ids: "default" or 8–32 lowercase letters and digits.
export const isSpaceId = (v: unknown): v is string => isIdentityId(v);

/** Validates the tab list the UI sends; returns null if it isn't one. */
export function cleanSession(data: unknown): SavedSession | null {
  const d = (data ?? {}) as Record<string, unknown>;
  if (!Array.isArray(d.tabs)) return null;
  const tabs = (d.tabs as Record<string, unknown>[])
    .filter((t) => t && isWebUrl(t.url))
    .slice(0, MAX_TABS)
    .map((t) => ({
      url: String(t.url),
      title: clip(t.title, 300),
      favicon: cleanFavicon(t.favicon),
      pinned: !!t.pinned,
      identity: isIdentityId(t.identity) ? t.identity : 'default',
      space: isSpaceId(t.space) ? t.space : 'default', // sessions saved before spaces existed land in the default space
    }));
  return { tabs, active: Math.max(0, Math.trunc(Number(d.active)) || 0) };
}

export function cleanSpace(raw: unknown): Space | null {
  const r = (raw ?? {}) as Record<string, unknown>;
  const name = clip(r.name, 40).trim();
  if (!isSpaceId(r.id) || !name) return null;
  const color = IDENTITY_COLORS.includes(r.color as IdentityColor) ? (r.color as IdentityColor) : 'blue';
  return { id: r.id, name, color, identity: isIdentityId(r.identity) ? r.identity : null };
}

/** Validates the space list; there is always a default space, and ids are unique. */
export function cleanSpaces(data: unknown): SavedSpaces {
  const d = (data ?? {}) as Record<string, unknown>;
  const seen = new Set<string>();
  const spaces: Space[] = [];
  for (const raw of Array.isArray(d.spaces) ? d.spaces : []) {
    const space = cleanSpace(raw);
    if (!space || seen.has(space.id) || spaces.length >= MAX_SPACES) continue;
    seen.add(space.id);
    spaces.push(space);
  }
  if (!seen.has('default')) {
    spaces.unshift({ ...DEFAULT_SPACE });
    if (spaces.length > MAX_SPACES) spaces.pop();
  }
  const active = typeof d.active === 'string' && spaces.some((s) => s.id === d.active) ? d.active : 'default';
  return { spaces, active };
}

/** The open tabs, saved so they can be restored on the next launch, and the spaces they belong to. */
export function createSessionStore(kv: KeyValueStore) {
  return {
    get: (): SavedSession | null => cleanSession(kv.get('session', null)),
    save(data: unknown): void {
      const session = cleanSession(data);
      if (session) kv.set('session', session);
    },
    // Spaces are settings, not browsing data: they're kept even when tabs aren't (e.g. "clear on exit").
    spaces: (): SavedSpaces => cleanSpaces(kv.get('spaces', null)),
    saveSpaces(data: unknown): SavedSpaces {
      const spaces = cleanSpaces(data);
      kv.set('spaces', spaces);
      return spaces;
    },
  };
}
export type SessionStore = ReturnType<typeof createSessionStore>;
