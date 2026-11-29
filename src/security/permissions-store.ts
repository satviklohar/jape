// Saved permission answers, per identity partition and site origin.
//
//  - identities (persist:jape, persist:jape-id-*): saved in the kv table under `sec.permissions`;
//  - private windows (jape-private-*): kept in memory only, and gone when Jape quits or the window
//    ends (dropPartition) — nothing about a private session ever reaches the disk.
// Everything read back from the database is re-validated, so a hand-edited value can't grant anything.

import type { KeyValueStore } from '../database/kv';
import { isAllowedPartition, isPrivatePartition } from '../browser/partitions';
import { isOneShot, parseKind, type Decision, type PermissionState, type StoredSite } from './permissions-kinds';
import { cleanOrigin } from './permissions-policy';

export const PERMISSIONS_KEY = 'sec.permissions';
const MAX_SITES_PER_PARTITION = 2000;
const MAX_KINDS_PER_SITE = 40;

interface SiteRecord {
  d: Record<string, Decision>;
  t: number;
}
type PartitionMap = Map<string, SiteRecord>; // origin → record
interface Saved {
  v: 1;
  sites: Record<string, Record<string, SiteRecord>>;
}

/** Keeps only valid partitions, origins, kinds and decisions. */
function sanitize(raw: unknown): Map<string, PartitionMap> {
  const out = new Map<string, PartitionMap>();
  const sites = (raw as Saved | null)?.sites;
  if (!sites || typeof sites !== 'object') return out;
  for (const [partition, origins] of Object.entries(sites)) {
    if (!isAllowedPartition(partition) || isPrivatePartition(partition) || !origins || typeof origins !== 'object') continue;
    const map: PartitionMap = new Map();
    for (const [origin, rec] of Object.entries(origins as Record<string, unknown>)) {
      if (!cleanOrigin(origin) || !rec || typeof rec !== 'object') continue;
      const d: Record<string, Decision> = {};
      for (const [kind, value] of Object.entries(((rec as SiteRecord).d ?? {}) as Record<string, unknown>)) {
        if (!parseKind(kind) || (value !== 'allow' && value !== 'block')) continue;
        if (value === 'allow' && isOneShot(kind)) continue;
        if (Object.keys(d).length >= MAX_KINDS_PER_SITE) break;
        d[kind] = value;
      }
      const t = Number((rec as SiteRecord).t);
      if (Object.keys(d).length) map.set(origin, { d, t: Number.isFinite(t) && t > 0 ? t : 0 });
      if (map.size >= MAX_SITES_PER_PARTITION) break;
    }
    if (map.size) out.set(partition, map);
  }
  return out;
}

export interface PermissionStore {
  get(partition: string, origin: string, kind: string): Decision | undefined;
  /** All answers for one site. */
  site(partition: string, origin: string): Record<string, Decision>;
  /** Saves an answer; 'ask' forgets it. Returns false (and changes nothing) for invalid input. */
  set(partition: string, origin: string, kind: string, state: PermissionState): boolean;
  resetSite(partition: string, origin: string): void;
  resetAll(): void;
  list(): StoredSite[];
  /** Forgets a partition (a private window that ended, an identity that was deleted). */
  dropPartition(partition: string): void;
}

export function createPermissionStore(kv: KeyValueStore, now: () => number = Date.now): PermissionStore {
  const saved = sanitize(kv.get<unknown>(PERMISSIONS_KEY, null));
  const memory = new Map<string, PartitionMap>(); // private windows

  const mapFor = (partition: string) => (isPrivatePartition(partition) ? memory : saved);
  const persist = () => {
    const sites: Saved['sites'] = {};
    for (const [partition, map] of saved) {
      if (!map.size) continue;
      sites[partition] = Object.fromEntries(map);
    }
    kv.set(PERMISSIONS_KEY, { v: 1, sites } satisfies Saved);
  };
  const valid = (partition: unknown, origin: unknown): boolean => isAllowedPartition(partition) && cleanOrigin(origin) !== null;

  return {
    get(partition, origin, kind) {
      if (!valid(partition, origin)) return undefined;
      return mapFor(partition).get(partition)?.get(origin)?.d[kind];
    },
    site(partition, origin) {
      if (!valid(partition, origin)) return {};
      return { ...(mapFor(partition).get(partition)?.get(origin)?.d ?? {}) };
    },
    set(partition, origin, kind, state) {
      if (!valid(partition, origin) || !parseKind(kind)) return false;
      if (state !== 'allow' && state !== 'block' && state !== 'ask') return false;
      if (state === 'allow' && isOneShot(kind)) return false;
      const store = mapFor(partition);
      let map = store.get(partition);
      const rec = map?.get(origin);
      if (state === 'ask') {
        if (!rec || !(kind in rec.d)) return true;
        delete rec.d[kind];
        rec.t = now();
        if (!Object.keys(rec.d).length) map!.delete(origin);
      } else {
        if (!map) store.set(partition, (map = new Map()));
        if (!rec && map.size >= MAX_SITES_PER_PARTITION) {
          // Make room by forgetting the site that was changed longest ago.
          let oldest: string | null = null;
          for (const [o, r] of map) if (oldest === null || r.t < map.get(oldest)!.t) oldest = o;
          if (oldest) map.delete(oldest);
        }
        const next = rec ?? { d: {}, t: 0 };
        if (!(kind in next.d) && Object.keys(next.d).length >= MAX_KINDS_PER_SITE) return false;
        next.d[kind] = state;
        next.t = now();
        map.set(origin, next);
      }
      if (store === saved) persist();
      return true;
    },
    resetSite(partition, origin) {
      if (!valid(partition, origin)) return;
      const store = mapFor(partition);
      if (store.get(partition)?.delete(origin) && store === saved) persist();
    },
    resetAll() {
      saved.clear();
      memory.clear();
      persist();
    },
    list() {
      const out: StoredSite[] = [];
      for (const store of [saved, memory])
        for (const [partition, map] of store)
          for (const [origin, rec] of map)
            out.push({ partition, origin, isPrivate: isPrivatePartition(partition), decisions: { ...rec.d }, updatedAt: rec.t });
      return out.sort((a, b) => b.updatedAt - a.updatedAt || a.origin.localeCompare(b.origin));
    },
    dropPartition(partition) {
      if (memory.delete(partition)) return;
      if (saved.delete(partition)) persist();
    },
  };
}
