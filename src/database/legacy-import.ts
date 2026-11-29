import fs from 'node:fs';
import type { Db } from './db';
import { createKeyValueStore } from './kv';
import { transaction } from './transaction';
import { cleanProfile } from '../accounts/profile';
import { applySettingsPatch, DEFAULT_SETTINGS } from '../settings/settings';
import { cleanSession } from '../tabs/session-store';
import { cleanFavicon, clip, isPlainObject, isWebUrl } from '../core/url';

/**
 * Jape 0.1 kept everything in jape.json. On first launch of a newer Jape this copies it into the
 * database, then renames the file to jape.json.migrated (kept as a backup, never read again).
 * Returns true if anything was imported.
 */
export function importLegacyJson(db: Db, jsonPath: string): boolean {
  if (!fs.existsSync(jsonPath)) return false;
  const kv = createKeyValueStore(db);
  // Import at most once: a jape.json written later (say, by an old copy of Jape that was still
  // running) must not add its history a second time.
  if (kv.get<number | null>('legacyImportedAt', null)) return false;
  let data: Record<string, unknown>;
  try {
    const parsed = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    if (!isPlainObject(parsed)) throw new Error('not an object');
    data = parsed;
  } catch (err) {
    console.error('Skipping unreadable jape.json:', (err as Error).message);
    return false;
  }

  transaction(db, () => {
    kv.set('legacyImportedAt', Date.now());
    const profile = cleanProfile(data.profile);
    if (profile) kv.set('profile', profile);
    if (isPlainObject(data.settings)) kv.set('settings', applySettingsPatch({ ...DEFAULT_SETTINGS }, data.settings));
    const session = cleanSession(data.session);
    if (session) kv.set('session', session);

    const addBookmark = db.prepare('INSERT OR IGNORE INTO bookmarks (url, title, favicon, added_at) VALUES (?, ?, ?, ?)');
    for (const b of Array.isArray(data.bookmarks) ? data.bookmarks : []) {
      if (isPlainObject(b) && isWebUrl(b.url)) addBookmark.run(String(b.url), clip(b.title || b.url, 200), cleanFavicon(b.favicon), Number(b.addedAt) || Date.now());
    }

    const addVisit = db.prepare('INSERT INTO history (url, title, favicon, visited_at) VALUES (?, ?, ?, ?)');
    for (const h of Array.isArray(data.history) ? data.history : []) {
      if (isPlainObject(h) && isWebUrl(h.url) && Number(h.visitedAt) > 0) addVisit.run(String(h.url), clip(h.title, 300), cleanFavicon(h.favicon), Number(h.visitedAt));
    }

    const addNote = db.prepare('INSERT OR REPLACE INTO notes (host, text, updated_at) VALUES (?, ?, ?)');
    for (const [host, note] of Object.entries(isPlainObject(data.notes) ? data.notes : {})) {
      if (isPlainObject(note) && String(note.text ?? '').trim()) addNote.run(clip(host, 253), clip(note.text, 20000), Number(note.updatedAt) || Date.now());
    }

    const addTime = db.prepare('INSERT OR REPLACE INTO site_time (day, host, seconds) VALUES (?, ?, ?)');
    for (const [day, hosts] of Object.entries(isPlainObject(data.siteTime) ? data.siteTime : {})) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !isPlainObject(hosts)) continue;
      for (const [host, secs] of Object.entries(hosts)) if (Number(secs) > 0) addTime.run(day, clip(host, 253), Number(secs));
    }
  });
  fs.renameSync(jsonPath, `${jsonPath}.migrated`);
  return true;
}
