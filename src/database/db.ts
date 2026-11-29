import { DatabaseSync } from 'node:sqlite';
import { migrate } from './migrations';

export type Db = DatabaseSync;

/** Opens (or creates) Jape's database and brings its schema up to date. Pass ':memory:' in tests. */
export function openDatabase(file: string): Db {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 3000;');
  migrate(db);
  return db;
}
