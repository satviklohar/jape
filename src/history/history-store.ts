import type { Db } from '../database/db';
import { cleanFavicon, clip, isWebUrl } from '../core/url';

export interface HistoryEntry {
  url: string;
  title: string;
  favicon: string | null;
  visitedAt: number;
}

/** How many entries the UI gets (it searches them in memory). The database keeps more. */
export const HISTORY_UI_LIMIT = 3000;
const HISTORY_KEEP = 50000;
/** A visit to the same URL within this window updates the existing entry instead of adding one. */
const REVISIT_MS = 30 * 60 * 1000;

export function createHistoryStore(db: Db) {
  const recent = db.prepare('SELECT url, title, favicon, visited_at AS visitedAt FROM history ORDER BY visited_at DESC LIMIT ?');
  const lastVisit = db.prepare('SELECT id, visited_at AS visitedAt FROM history WHERE url = ? ORDER BY visited_at DESC LIMIT 1');
  const insert = db.prepare('INSERT INTO history (url, title, favicon, visited_at) VALUES (?, ?, ?, ?)');
  const touch = db.prepare(`UPDATE history SET title = CASE WHEN ?1 <> '' THEN ?1 ELSE title END, favicon = COALESCE(?2, favicon) WHERE id = ?3`);
  const removeAt = db.prepare('DELETE FROM history WHERE visited_at = ?');
  const prune = db.prepare('DELETE FROM history WHERE id NOT IN (SELECT id FROM history ORDER BY visited_at DESC LIMIT ?)');
  let insertsSincePrune = 0;

  const list = (limit = HISTORY_UI_LIMIT) => recent.all(limit) as unknown as HistoryEntry[];

  return {
    list,
    visit(input: unknown, now = Date.now()): void {
      const v = (input ?? {}) as Record<string, unknown>;
      const url = String(v.url ?? '');
      if (!isWebUrl(url)) return;
      const title = clip(v.title, 300);
      const favicon = cleanFavicon(v.favicon);
      const last = lastVisit.get(url) as { id: number; visitedAt: number } | undefined;
      if (last && now - last.visitedAt < REVISIT_MS) {
        touch.run(title, favicon, last.id);
        return;
      }
      insert.run(url, title, favicon, now);
      if (++insertsSincePrune >= 500) {
        insertsSincePrune = 0;
        prune.run(HISTORY_KEEP);
      }
    },
    /** Entries are identified by their visit time, which is what the UI holds. */
    remove(visitedAt: unknown): HistoryEntry[] {
      removeAt.run(Number(visitedAt) || 0);
      return list();
    },
    clear(): void {
      db.exec('DELETE FROM history');
    },
  };
}
export type HistoryStore = ReturnType<typeof createHistoryStore>;
