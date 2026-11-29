import type { Db } from '../database/db';
import { clip } from '../core/url';

export interface Note {
  text: string;
  updatedAt: number;
}

/** Page Notes: one note per site (by host name). */
export function createNotesStore(db: Db) {
  const all = db.prepare('SELECT host, text, updated_at AS updatedAt FROM notes');
  const upsert = db.prepare('INSERT INTO notes (host, text, updated_at) VALUES (?, ?, ?) ON CONFLICT (host) DO UPDATE SET text = excluded.text, updated_at = excluded.updated_at');
  const remove = db.prepare('DELETE FROM notes WHERE host = ?');
  return {
    all(): Record<string, Note> {
      return Object.fromEntries((all.all() as { host: string; text: string; updatedAt: number }[]).map((r) => [r.host, { text: r.text, updatedAt: r.updatedAt }]));
    },
    /** Saves a note; an empty note deletes it. */
    set(host: unknown, text: unknown, now = Date.now()): void {
      const key = clip(host, 253);
      if (!key) return;
      const value = clip(text, 20000);
      if (value.trim()) upsert.run(key, value, now);
      else remove.run(key);
    },
  };
}
export type NotesStore = ReturnType<typeof createNotesStore>;
