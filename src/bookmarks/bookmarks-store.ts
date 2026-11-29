import type { Db } from '../database/db';
import { transaction } from '../database/transaction';
import { cleanFavicon, clip, isWebUrl } from '../core/url';

export interface Bookmark {
  url: string;
  title: string;
  favicon: string | null;
  addedAt: number;
}

export function createBookmarksStore(db: Db) {
  const all = db.prepare('SELECT url, title, favicon, added_at AS addedAt FROM bookmarks ORDER BY added_at DESC');
  const insert = db.prepare('INSERT OR IGNORE INTO bookmarks (url, title, favicon, added_at) VALUES (?, ?, ?, ?)');
  const remove = db.prepare('DELETE FROM bookmarks WHERE url = ?');
  const list = () => all.all() as unknown as Bookmark[];
  return {
    list,
    /** Adds a bookmark unless the URL is already saved. Returns the full list, newest first. */
    add(input: unknown, addedAt = Date.now()): Bookmark[] {
      const b = (input ?? {}) as Record<string, unknown>;
      const url = String(b.url ?? '');
      if (isWebUrl(url)) insert.run(url, clip(b.title || url, 200), cleanFavicon(b.favicon), addedAt);
      return list();
    },
    /** Adds many bookmarks at once (e.g. an import). Returns how many were new. */
    addMany(items: { url: string; title?: string; favicon?: string | null; addedAt?: number }[]): number {
      let added = 0;
      transaction(db, () => {
        for (const b of items) {
          if (isWebUrl(b.url)) added += Number(insert.run(b.url, clip(b.title || b.url, 200), cleanFavicon(b.favicon), b.addedAt ?? Date.now()).changes);
        }
      });
      return added;
    },
    remove(url: unknown): Bookmark[] {
      remove.run(String(url ?? ''));
      return list();
    },
  };
}
export type BookmarksStore = ReturnType<typeof createBookmarksStore>;
