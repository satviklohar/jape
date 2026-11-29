import type { Db } from './db';

/** Small JSON values (settings, profile, saved session) stored by key. */
export interface KeyValueStore {
  get<T>(key: string, fallback: T): T;
  set(key: string, value: unknown): void;
  delete(key: string): void;
}

export function createKeyValueStore(db: Db): KeyValueStore {
  const select = db.prepare('SELECT value FROM kv WHERE key = ?');
  const upsert = db.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value');
  const remove = db.prepare('DELETE FROM kv WHERE key = ?');
  return {
    get<T>(key: string, fallback: T): T {
      const row = select.get(key) as { value: string } | undefined;
      if (!row) return fallback;
      try {
        return JSON.parse(row.value) as T;
      } catch {
        return fallback;
      }
    },
    set(key, value) {
      upsert.run(key, JSON.stringify(value));
    },
    delete(key) {
      remove.run(key);
    },
  };
}
