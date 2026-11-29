import { openDatabase } from '../src/database/db';
import { createKeyValueStore } from '../src/database/kv';

/** A fresh, fully migrated in-memory database. */
export function memoryDb() {
  const db = openDatabase(':memory:');
  return { db, kv: createKeyValueStore(db) };
}
