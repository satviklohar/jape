import type { KeyValueStore } from '../database/kv';
import { clip } from '../core/url';

// Identities ("Personal", "Work", "Client A"…): each one browses in its own Chromium session, so
// logins, cookies and site storage never mix. "default" is the original profile (persist:jape).

export const IDENTITY_COLORS = ['gray', 'blue', 'green', 'orange', 'purple', 'pink', 'teal'] as const;
export type IdentityColor = (typeof IDENTITY_COLORS)[number];

export interface Identity {
  id: string;
  name: string;
  color: IdentityColor;
}

export const DEFAULT_IDENTITY: Identity = { id: 'default', name: 'Personal', color: 'gray' };
export const MAX_IDENTITIES = 12;
const ID = /^(default|[a-z0-9]{8,32})$/;

export const isIdentityId = (v: unknown): v is string => typeof v === 'string' && ID.test(v);

export function cleanIdentity(raw: unknown): Identity | null {
  const r = (raw ?? {}) as Record<string, unknown>;
  const name = clip(r.name, 40).trim();
  if (!isIdentityId(r.id) || !name) return null;
  const color = IDENTITY_COLORS.includes(r.color as IdentityColor) ? (r.color as IdentityColor) : 'blue';
  return { id: r.id, name, color };
}

export function createIdentitiesStore(kv: KeyValueStore) {
  const read = (): Identity[] => {
    const stored = (kv.get<unknown[]>('identities', []) ?? []).map(cleanIdentity).filter((i): i is Identity => !!i);
    const others = stored.filter((i) => i.id !== 'default');
    return [stored.find((i) => i.id === 'default') ?? DEFAULT_IDENTITY, ...others];
  };
  return {
    list: read,
    /** Adds a new identity or renames/recolours an existing one. Returns the full list. */
    save(raw: unknown): Identity[] | { error: string } {
      const identity = cleanIdentity(raw);
      if (!identity) return { error: 'Give the identity a name.' };
      const list = read();
      const i = list.findIndex((x) => x.id === identity.id);
      if (i >= 0) list[i] = identity;
      else if (list.length >= MAX_IDENTITIES) return { error: `You can have up to ${MAX_IDENTITIES} identities.` };
      else list.push(identity);
      kv.set('identities', list);
      return list;
    },
    /** Removes an identity (not the default one). The caller wipes its browsing data. */
    remove(id: unknown): Identity[] {
      if (!isIdentityId(id) || id === 'default') return read();
      const list = read().filter((x) => x.id !== id);
      kv.set('identities', list);
      return list;
    },
  };
}
export type IdentitiesStore = ReturnType<typeof createIdentitiesStore>;
