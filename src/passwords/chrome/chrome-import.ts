// Imports bookmarks, history and passwords from a Chrome profile. Chrome keeps its SQLite files
// locked while it runs, so they're copied to a private temporary folder first (Chrome doesn't need
// to be closed); the copies are deleted afterwards. Each part is imported independently: if one
// fails (e.g. the user denies Keychain access), the others still go through.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { BookmarksStore } from '../../bookmarks/bookmarks-store';
import type { HistoryStore } from '../../history/history-store';
import type { ImportChoice, ImportCounts, ImportResult, ImportStep } from '../types';
import type { ImportedLogin } from '../vault';
import { parseChromeBookmarks } from './chrome-bookmarks';
import { chromeKey, decryptChromePassword, domainCandidates } from './chrome-crypto';
import { FILES } from './chrome-profiles';
import { chromeTimeToMs } from './chrome-time';

export const HISTORY_LIMIT = 20000;
const BATCH = 400;

export interface ChromeImportDeps {
  /** The chosen profile's folder (already checked against the detected profiles). */
  profileDir: string;
  bookmarks: Pick<BookmarksStore, 'addMany'>;
  history: Pick<HistoryStore, 'visit' | 'list'>;
  /** Saves logins into Jape's vault; null when encryption isn't available. */
  saveLogins: ((logins: ImportedLogin[], never: string[]) => Promise<{ imported: number; updated: number; skipped: number; neverSites: number }>) | null;
  keychainPassword: () => Promise<string>;
  onStep?: (step: ImportStep) => void;
  tmpRoot?: string;
}

/** Lets the main process breathe (IPC, rendering) during long imports. */
const breathe = () => new Promise<void>((resolve) => setImmediate(resolve));

const message = (err: unknown) => (err instanceof Error && err.message ? err.message : 'Something went wrong.');

/** Copies a SQLite file (and its write-ahead log, if any) and opens the copy. */
function openCopy(source: string, tmpDir: string): DatabaseSync {
  const target = path.join(tmpDir, `${path.basename(source).replace(/\W/g, '_')}.sqlite`);
  fs.copyFileSync(source, target);
  if (fs.existsSync(`${source}-wal`)) fs.copyFileSync(`${source}-wal`, `${target}-wal`);
  return new DatabaseSync(target);
}

async function importBookmarks(deps: ChromeImportDeps): Promise<ImportCounts> {
  const file = path.join(deps.profileDir, FILES.bookmarks);
  if (!fs.existsSync(file)) return { imported: 0, skipped: 0, error: 'This profile has no bookmarks file.' };
  const { bookmarks, skipped } = parseChromeBookmarks(fs.readFileSync(file, 'utf8'));
  let imported = 0;
  for (let i = 0; i < bookmarks.length; i += BATCH) {
    imported += deps.bookmarks.addMany(bookmarks.slice(i, i + BATCH).map((b) => ({ url: b.url, title: b.title, addedAt: b.addedAt ?? Date.now() })));
    await breathe();
  }
  return { imported, skipped: skipped + bookmarks.length - imported };
}

async function importHistory(deps: ChromeImportDeps, tmpDir: string): Promise<ImportCounts> {
  const file = path.join(deps.profileDir, FILES.history);
  if (!fs.existsSync(file)) return { imported: 0, skipped: 0, error: 'This profile has no history file.' };
  const db = openCopy(file, tmpDir);
  let rows: { url: string; title: string | null; t: bigint }[];
  try {
    const stmt = db.prepare('SELECT u.url AS url, u.title AS title, v.visit_time AS t FROM visits v JOIN urls u ON u.id = v.url ORDER BY v.visit_time DESC LIMIT ?');
    stmt.setReadBigInts(true);
    rows = stmt.all(HISTORY_LIMIT) as unknown as typeof rows;
  } finally {
    db.close();
  }
  const before = deps.history.list(-1).length;
  let skipped = 0;
  // Oldest first, so Jape's "same page within 30 minutes" merging works like it does for live visits.
  for (let i = rows.length - 1, n = 0; i >= 0; i--, n++) {
    const row = rows[i];
    const at = chromeTimeToMs(row.t);
    if (!at || typeof row.url !== 'string' || !/^https?:\/\//i.test(row.url)) skipped++;
    else deps.history.visit({ url: row.url, title: row.title ?? '' }, at);
    if (n % BATCH === BATCH - 1) await breathe();
  }
  const imported = Math.max(0, Math.min(rows.length - skipped, deps.history.list(-1).length - before));
  return { imported, skipped: rows.length - imported };
}

interface LoginRow {
  origin_url: string;
  username_value: string | null;
  password_value: Uint8Array | null;
  signon_realm: string | null;
  date_created: bigint | null;
  date_last_used: bigint | null;
  times_used: bigint | null;
  blacklisted_by_user: bigint | null;
}

function readLogins(file: string, tmpDir: string): LoginRow[] {
  const db = openCopy(file, tmpDir);
  try {
    const cols = new Set((db.prepare('PRAGMA table_info(logins)').all() as { name: string }[]).map((c) => c.name));
    if (!cols.has('origin_url') || !cols.has('password_value')) throw new Error("This profile's password file isn't in a format Jape knows.");
    const col = (name: string) => (cols.has(name) ? name : `NULL AS ${name}`);
    const stmt = db.prepare(
      `SELECT origin_url, ${col('username_value')}, password_value, ${col('signon_realm')}, ${col('date_created')}, ${col('date_last_used')}, ${col('times_used')}, ${col('blacklisted_by_user')} FROM logins`,
    );
    stmt.setReadBigInts(true);
    return stmt.all() as unknown as LoginRow[];
  } finally {
    db.close();
  }
}

async function importPasswords(deps: ChromeImportDeps, tmpDir: string): Promise<NonNullable<ImportResult['passwords']>> {
  const empty = { imported: 0, updated: 0, skipped: 0, failed: 0, neverSites: 0 };
  if (!deps.saveLogins) return { ...empty, error: "Secure storage isn't available, so Jape can't store passwords." };
  const file = path.join(deps.profileDir, FILES.passwords);
  if (!fs.existsSync(file)) return { ...empty, error: 'This profile has no saved passwords file.' };

  const rows = readLogins(file, tmpDir);
  const never = rows.filter((r) => Number(r.blacklisted_by_user ?? 0) === 1).map((r) => r.origin_url);
  const saved = rows.filter((r) => Number(r.blacklisted_by_user ?? 0) !== 1);
  // Rows without a password (e.g. "Sign in with Google" entries) or for non-web origins are skipped.
  const usable = saved.filter((r) => r.password_value && r.password_value.length > 0 && /^https?:\/\//i.test(r.origin_url ?? ''));
  let skipped = saved.length - usable.length;

  const logins: ImportedLogin[] = [];
  let failed = 0;
  if (usable.length > 0) {
    deps.onStep?.('keychain');
    let key: Buffer;
    try {
      key = chromeKey(await deps.keychainPassword());
    } catch (err) {
      // Denied or not found: report the passwords as skipped (never-save sites need no key).
      const counts = never.length ? await deps.saveLogins([], never) : { neverSites: 0 };
      return { ...empty, skipped: skipped + usable.length, neverSites: counts.neverSites, error: message(err) };
    }
    deps.onStep?.('passwords');
    for (const row of usable) {
      const password = decryptChromePassword(row.password_value!, key, domainCandidates(row.origin_url, row.signon_realm ?? ''));
      if (password === null) {
        failed++;
        continue;
      }
      logins.push({
        origin: row.origin_url,
        username: row.username_value ?? '',
        password,
        createdAt: chromeTimeToMs(row.date_created),
        lastUsedAt: chromeTimeToMs(row.date_last_used),
        timesUsed: row.times_used == null ? 0 : Number(row.times_used),
      });
    }
  }
  const counts = await deps.saveLogins(logins, never);
  skipped += counts.skipped;
  return { imported: counts.imported, updated: counts.updated, skipped, failed, neverSites: counts.neverSites };
}

export async function importFromChrome(choice: ImportChoice, deps: ChromeImportDeps): Promise<ImportResult> {
  const tmpDir = fs.mkdtempSync(path.join(deps.tmpRoot ?? os.tmpdir(), 'jape-chrome-import-'));
  const result: ImportResult = {};
  try {
    if (choice.bookmarks) {
      deps.onStep?.('bookmarks');
      result.bookmarks = await importBookmarks(deps).catch((err) => ({ imported: 0, skipped: 0, error: `Bookmarks couldn't be read: ${message(err)}` }));
    }
    if (choice.history) {
      deps.onStep?.('history');
      result.history = await importHistory(deps, tmpDir).catch((err) => ({ imported: 0, skipped: 0, error: `History couldn't be read: ${message(err)}` }));
    }
    if (choice.passwords) {
      deps.onStep?.('passwords');
      result.passwords = await importPasswords(deps, tmpDir).catch((err) => ({
        imported: 0,
        updated: 0,
        skipped: 0,
        failed: 0,
        neverSites: 0,
        error: `Passwords couldn't be read: ${message(err)}`,
      }));
    }
  } finally {
    // The copies hold encrypted passwords and browsing history: never leave them behind.
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  return result;
}
