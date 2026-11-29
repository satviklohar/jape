import type { KeyValueStore } from '../database/kv';

// The downloads list that survives restarts: the last 200 downloads, as one JSON value in kv (no
// migration needed). Private-tab downloads are never written here.

export const HISTORY_KEY = 'downloads.history';
export const HISTORY_LIMIT = 200;

export type DownloadState = 'progressing' | 'completed' | 'cancelled' | 'interrupted';

/** One download as remembered between launches. */
export interface DownloadRecord {
  id: number;
  filename: string;
  url: string;
  path: string;
  host: string;
  /** The web session it came from, so Retry downloads it with the same logins. */
  partition: string;
  received: number;
  total: number;
  state: DownloadState;
  startedAt: number;
  finishedAt: number | null;
  /** Why it failed (interrupted only). */
  error?: string;
  /** Cancelled because the user chose Discard on the "keep or discard?" warning. */
  discarded?: boolean;
}

const STATES = new Set<DownloadState>(['progressing', 'completed', 'cancelled', 'interrupted']);
const str = (v: unknown, max = 4096) => (typeof v === 'string' ? v.slice(0, max) : '');
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

/** A stored record, checked field by field (kv content is never trusted blindly). */
export function cleanRecord(raw: unknown): DownloadRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = num(r.id);
  const filename = str(r.filename, 1024);
  if (!id || !filename || !STATES.has(r.state as DownloadState)) return null;
  const rec: DownloadRecord = {
    id,
    filename,
    url: str(r.url, 8192),
    path: str(r.path),
    host: str(r.host, 512),
    partition: str(r.partition, 128),
    received: num(r.received),
    total: num(r.total),
    // Anything still "downloading" when Jape last closed didn't finish.
    state: r.state === 'progressing' ? 'interrupted' : (r.state as DownloadState),
    startedAt: num(r.startedAt),
    finishedAt: typeof r.finishedAt === 'number' ? r.finishedAt : null,
  };
  if (r.state === 'progressing') {
    rec.error = 'Jape was closed before it finished';
    rec.finishedAt = rec.finishedAt ?? rec.startedAt;
  } else if (r.error) rec.error = str(r.error, 200);
  if (r.discarded === true) rec.discarded = true;
  return rec;
}

/** The newest `limit` records (by id, which only ever grows). */
export function prune<T extends { id: number }>(records: T[], limit = HISTORY_LIMIT): T[] {
  return [...records].sort((a, b) => b.id - a.id).slice(0, limit);
}

export function createDownloadHistory(kv: KeyValueStore | undefined, limit = HISTORY_LIMIT) {
  return {
    load(): DownloadRecord[] {
      if (!kv) return [];
      const raw = kv.get<unknown>(HISTORY_KEY, []);
      const list = Array.isArray(raw) ? raw.map(cleanRecord).filter((r): r is DownloadRecord => !!r) : [];
      return prune(list, limit);
    },
    save(records: DownloadRecord[]): void {
      if (!kv) return;
      kv.set(HISTORY_KEY, prune(records, limit));
    },
  };
}
export type DownloadHistory = ReturnType<typeof createDownloadHistory>;
