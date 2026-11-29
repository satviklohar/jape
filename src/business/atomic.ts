import type { Db } from '../database/db';

let counter = 0;

/**
 * Runs `fn` so that all of its writes land or none do. Unlike database/transaction.ts this nests:
 * it uses a SAVEPOINT, so a store method that is atomic on its own (creating an invoice) can be
 * part of a bigger atomic change (turning time entries into that invoice).
 */
export function atomic<T>(db: Db, fn: () => T): T {
  const name = `biz_sp_${++counter}`;
  db.exec(`SAVEPOINT ${name}`);
  try {
    const result = fn();
    db.exec(`RELEASE ${name}`);
    return result;
  } catch (err) {
    db.exec(`ROLLBACK TO ${name}`);
    db.exec(`RELEASE ${name}`);
    throw err;
  }
}
