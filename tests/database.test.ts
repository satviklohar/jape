import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../src/database/db';
import { SCHEMA_VERSION } from '../src/database/migrations';
import { importLegacyJson } from '../src/database/legacy-import';
import { createProfileStore } from '../src/accounts/profile';
import { createSettingsStore, DEFAULT_SETTINGS } from '../src/settings/settings';
import { createBookmarksStore } from '../src/bookmarks/bookmarks-store';
import { createHistoryStore } from '../src/history/history-store';
import { createNotesStore } from '../src/notes/notes-store';
import { createSiteTimeStore } from '../src/history/site-time-store';
import { createKeyValueStore } from '../src/database/kv';
import { uniquePath } from '../src/downloads/download-manager';
import { memoryDb } from './helpers';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'jape-test-'));

describe('migrations', () => {
  it('brings a new database to the current schema and is idempotent', () => {
    const dir = tmp();
    const file = path.join(dir, 'jape.db');
    openDatabase(file).close();
    const db = openDatabase(file);
    expect((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(SCHEMA_VERSION);
    db.close();
  });

  it('refuses a database from a newer Jape', () => {
    const dir = tmp();
    const file = path.join(dir, 'jape.db');
    const db = openDatabase(file);
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`);
    db.close();
    expect(() => openDatabase(file)).toThrow(/newer Jape/);
  });
});

describe('legacy jape.json import', () => {
  it('imports valid data, drops invalid entries, and keeps the file as a backup', () => {
    const dir = tmp();
    const json = path.join(dir, 'jape.json');
    fs.writeFileSync(
      json,
      JSON.stringify({
        profile: { email: 'Me@Example.com' },
        settings: { theme: 'dark', accent: 'bogus' },
        bookmarks: [{ url: 'https://a.com', title: 'A', addedAt: 10 }, { url: 'javascript:x' }],
        history: [{ url: 'https://a.com/1', title: 'One', visitedAt: 100 }, { url: 'https://b.com' }],
        notes: { 'a.com': { text: 'note', updatedAt: 3 }, 'b.com': { text: '  ' } },
        siteTime: { '2026-11-27': { 'a.com': 60 }, 'bad-day': { 'x.com': 5 } },
        session: { tabs: [{ url: 'https://a.com', title: 'A' }], active: 0 },
      }),
    );
    const { db } = memoryDb();
    expect(importLegacyJson(db, json)).toBe(true);
    expect(fs.existsSync(json)).toBe(false);
    expect(fs.existsSync(`${json}.migrated`)).toBe(true);

    const kv = createKeyValueStore(db);
    expect(createProfileStore(kv).get()?.email).toBe('me@example.com');
    expect(createSettingsStore(kv).get()).toMatchObject({ theme: 'dark', accent: DEFAULT_SETTINGS.accent }); // invalid accent → default
    expect(createBookmarksStore(db).list().map((b) => b.url)).toEqual(['https://a.com']);
    expect(createHistoryStore(db).list().map((h) => h.url)).toEqual(['https://a.com/1']);
    expect(Object.keys(createNotesStore(db).all())).toEqual(['a.com']);
    expect(createSiteTimeStore(db).today(new Date(2026, 10, 27, 12))).toEqual({ 'a.com': 60 });

    expect(importLegacyJson(db, json)).toBe(false); // nothing left to import

    // A jape.json that reappears later (an old Jape still running) is not imported twice.
    fs.writeFileSync(json, JSON.stringify({ history: [{ url: 'https://a.com/1', visitedAt: 100 }] }));
    expect(importLegacyJson(db, json)).toBe(false);
    expect(createHistoryStore(db).list()).toHaveLength(1);
  });

  it('leaves an unreadable file alone', () => {
    const dir = tmp();
    const json = path.join(dir, 'jape.json');
    fs.writeFileSync(json, '{broken');
    const { db } = memoryDb();
    expect(importLegacyJson(db, json)).toBe(false);
    expect(fs.existsSync(json)).toBe(true);
  });
});

describe('downloads', () => {
  it('picks a free file name', () => {
    const taken = new Set(['/d/report.pdf', '/d/report (1).pdf']);
    expect(uniquePath('/d', 'report.pdf', (p) => taken.has(p))).toBe('/d/report (2).pdf');
    expect(uniquePath('/d', '', () => false)).toBe('/d/download');
  });
});
