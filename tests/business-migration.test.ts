import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { createBusiness } from '../src/business/business';
import { migrate, SCHEMA_VERSION } from '../src/database/migrations';

// Frozen copy of schema versions 1 and 2 exactly as Jape 0.2 shipped them, to test upgrading a real
// v2 database. Never change this: it's what existing users have on disk.
const SCHEMA_V1_V2 = `
  CREATE TABLE kv (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL            -- JSON
  );
  CREATE TABLE bookmarks (
    url      TEXT PRIMARY KEY,
    title    TEXT NOT NULL,
    favicon  TEXT,
    added_at INTEGER NOT NULL
  );
  CREATE TABLE history (
    id         INTEGER PRIMARY KEY,
    url        TEXT NOT NULL,
    title      TEXT NOT NULL DEFAULT '',
    favicon    TEXT,
    visited_at INTEGER NOT NULL
  );
  CREATE INDEX history_by_time ON history (visited_at DESC);
  CREATE INDEX history_by_url  ON history (url, visited_at DESC);
  CREATE TABLE notes (
    host       TEXT PRIMARY KEY,
    text       TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE site_time (
    day     TEXT NOT NULL,         -- YYYY-MM-DD, local time
    host    TEXT NOT NULL,
    seconds REAL NOT NULL,
    PRIMARY KEY (day, host)
  );
  

  CREATE TABLE biz_clients (
    id         INTEGER PRIMARY KEY,
    name       TEXT NOT NULL,
    company    TEXT NOT NULL DEFAULT '',
    email      TEXT NOT NULL DEFAULT '',
    phone      TEXT NOT NULL DEFAULT '',
    website    TEXT NOT NULL DEFAULT '',
    status     TEXT NOT NULL DEFAULT 'lead' CHECK (status IN ('lead', 'active', 'past')),
    follow_up  TEXT,
    notes      TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX biz_clients_by_follow_up ON biz_clients (follow_up) WHERE follow_up IS NOT NULL;

  CREATE TABLE biz_client_log (
    id         INTEGER PRIMARY KEY,
    client_id  INTEGER NOT NULL REFERENCES biz_clients (id) ON DELETE CASCADE,
    day        TEXT NOT NULL,
    kind       TEXT NOT NULL CHECK (kind IN ('call', 'email', 'meeting', 'note')),
    text       TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX biz_client_log_by_client ON biz_client_log (client_id, day DESC);

  CREATE TABLE biz_projects (
    id          INTEGER PRIMARY KEY,
    name        TEXT NOT NULL,
    client_id   INTEGER REFERENCES biz_clients (id) ON DELETE SET NULL,
    description TEXT NOT NULL DEFAULT '',
    color       TEXT NOT NULL DEFAULT '#6366f1',
    status      TEXT NOT NULL DEFAULT 'planning' CHECK (status IN ('planning', 'active', 'on_hold', 'done')),
    start_date  TEXT,
    deadline    TEXT,
    budget      INTEGER,                    -- minor units of currency, NULL = no budget
    currency    TEXT NOT NULL DEFAULT 'USD',
    links       TEXT NOT NULL DEFAULT '[]', -- JSON [{ label, url }]
    notes       TEXT NOT NULL DEFAULT '',
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL
  );
  CREATE INDEX biz_projects_by_client ON biz_projects (client_id);

  CREATE TABLE biz_tasks (
    id         INTEGER PRIMARY KEY,
    title      TEXT NOT NULL,
    project_id INTEGER REFERENCES biz_projects (id) ON DELETE CASCADE,
    due_date   TEXT,
    priority   TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high')),
    done       INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
    done_at    INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX biz_tasks_by_project ON biz_tasks (project_id);
  CREATE INDEX biz_tasks_by_due ON biz_tasks (done, due_date);

  CREATE TABLE biz_invoices (
    id             INTEGER PRIMARY KEY,
    number         TEXT NOT NULL UNIQUE,
    seq            INTEGER NOT NULL,
    client_id      INTEGER NOT NULL REFERENCES biz_clients (id) ON DELETE RESTRICT,
    project_id     INTEGER REFERENCES biz_projects (id) ON DELETE SET NULL,
    issue_date     TEXT NOT NULL,
    due_date       TEXT NOT NULL,
    currency       TEXT NOT NULL,
    items          TEXT NOT NULL DEFAULT '[]', -- JSON [{ description, quantity, unitPrice (minor), taxRate (%) }]
    discount_type  TEXT NOT NULL DEFAULT 'none' CHECK (discount_type IN ('none', 'percent', 'amount')),
    discount_value INTEGER NOT NULL DEFAULT 0, -- percent × 1000, or minor units
    notes          TEXT NOT NULL DEFAULT '',
    terms          TEXT NOT NULL DEFAULT '',
    status         TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'paid')),
    sent_date      TEXT,
    paid_date      TEXT,
    subtotal       INTEGER NOT NULL DEFAULT 0, -- totals are derived from items on save
    discount       INTEGER NOT NULL DEFAULT 0,
    tax            INTEGER NOT NULL DEFAULT 0,
    total          INTEGER NOT NULL DEFAULT 0,
    created_at     INTEGER NOT NULL,
    updated_at     INTEGER NOT NULL
  );
  CREATE INDEX biz_invoices_by_client ON biz_invoices (client_id);
  CREATE INDEX biz_invoices_by_project ON biz_invoices (project_id);
  CREATE INDEX biz_invoices_by_status ON biz_invoices (status, due_date);
  
PRAGMA user_version = 2;
`;

const version = (db: DatabaseSync) => (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
const columns = (db: DatabaseSync, table: string) => (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
const indexes = (db: DatabaseSync, table: string) => (db.prepare(`PRAGMA index_list(${table})`).all() as { name: string }[]).map((c) => c.name).sort();

describe('migration 3: time tracking and proposals', () => {
  it('creates the new tables, columns and indexes on a fresh database', () => {
    const db = new DatabaseSync(':memory:');
    migrate(db);
    expect(SCHEMA_VERSION).toBe(3);
    expect(version(db)).toBe(3);
    expect(columns(db, 'biz_projects')).toContain('hourly_rate');
    expect(columns(db, 'biz_time_entries')).toEqual([
      'id', 'project_id', 'task_id', 'description', 'day', 'start_at', 'end_at', 'seconds', 'running', 'billable', 'hourly_rate', 'currency', 'invoice_id', 'created_at', 'updated_at',
    ]);
    expect(columns(db, 'biz_proposals')).toContain('valid_until');
    expect(indexes(db, 'biz_time_entries')).toEqual(['biz_time_by_day', 'biz_time_by_invoice', 'biz_time_by_project', 'biz_time_by_start', 'biz_time_by_task', 'biz_time_one_running']);
    expect(indexes(db, 'biz_proposals')).toEqual(expect.arrayContaining(['biz_proposals_by_client', 'biz_proposals_by_invoice', 'biz_proposals_by_project', 'biz_proposals_by_status']));
    const fks = (db.prepare('PRAGMA foreign_key_list(biz_time_entries)').all() as { table: string; on_delete: string }[]).map((f) => `${f.table}:${f.on_delete}`).sort();
    expect(fks).toEqual(['biz_invoices:SET NULL', 'biz_projects:SET NULL', 'biz_tasks:SET NULL']);
  });

  it('enforces its CHECK constraints and the single running timer at the database level', () => {
    const db = new DatabaseSync(':memory:');
    migrate(db);
    const ins = db.prepare('INSERT INTO biz_time_entries (day, start_at, end_at, seconds, running, currency, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, 0)');
    ins.run('2026-11-27', 1000, null, 0, 1, 'USD'); // a running timer
    expect(() => ins.run('2026-11-27', 2000, null, 0, 1, 'USD')).toThrow(/UNIQUE/); // a second one
    expect(() => ins.run('2026-11-27', 5000, 4000, 1, 0, 'USD')).toThrow(/CHECK/); // ends before it starts
    expect(() => ins.run('2026-11-27', null, null, 0, 0, 'USD')).toThrow(/CHECK/); // zero length
    expect(() => ins.run('2026-11-27', null, 9000, 9, 0, 'USD')).toThrow(/CHECK/); // end without start
    expect(() => ins.run('2026-11-27', null, null, -5, 0, 'USD')).toThrow(/CHECK/);
    ins.run('2026-11-27', null, null, 60, 0, 'USD'); // duration-only is fine
    db.exec("INSERT INTO biz_projects (name, created_at, updated_at) VALUES ('P', 0, 0)");
    expect(() => db.exec('UPDATE biz_projects SET hourly_rate = -1')).toThrow(/CHECK/);
    db.exec("INSERT INTO biz_clients (name, created_at, updated_at) VALUES ('C', 0, 0)");
    const prop = db.prepare("INSERT INTO biz_proposals (number, seq, client_id, title, issue_date, valid_until, currency, status, created_at, updated_at) VALUES (?, 1, 1, 'T', ?, ?, 'USD', ?, 0, 0)");
    expect(() => prop.run('Q1', '2026-11-27', '2026-11-01', 'draft')).toThrow(/CHECK/);
    expect(() => prop.run('Q2', '2026-11-27', '2026-12-27', 'expired')).toThrow(/CHECK/); // expired is computed, never stored
    prop.run('Q3', '2026-11-27', '2026-12-27', 'sent');
  });

  it('upgrades an existing v2 database and keeps its data', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(SCHEMA_V1_V2);
    expect(version(db)).toBe(2);
    db.exec(`INSERT INTO kv VALUES ('biz.company', '{"name":"Studio","invoicePrefix":"INV-","defaultCurrency":"EUR","defaultDueDays":14}');
      INSERT INTO biz_clients (name, status, created_at, updated_at) VALUES ('Ada', 'active', 1, 1);
      INSERT INTO biz_projects (name, client_id, currency, created_at, updated_at) VALUES ('Site', 1, 'EUR', 1, 1);
      INSERT INTO biz_invoices (number, seq, client_id, project_id, issue_date, due_date, currency, items, total, created_at, updated_at)
        VALUES ('INV-0001', 1, 1, 1, '2026-11-01', '2026-11-15', 'EUR', '[{"description":"Work","quantity":1,"unitPrice":5000,"taxRate":0}]', 5000, 1, 1);`);
    migrate(db);
    expect(version(db)).toBe(3);
    const biz = createBusiness(db);
    expect(biz.projects.list()[0]).toMatchObject({ name: 'Site', hourlyRate: null, trackedSeconds: 0, unbilledSeconds: 0 });
    expect(biz.invoices.list()[0]).toMatchObject({ number: 'INV-0001', total: 5000, timeEntryCount: 0, proposalId: null });
    // Company details saved before proposals existed pick up the new defaults.
    expect(biz.company.get()).toMatchObject({ name: 'Studio', defaultCurrency: 'EUR', proposalPrefix: 'QUO-', defaultValidDays: 30, defaultHourlyRate: 0 });
    // And the new features work on the upgraded database.
    const entry = biz.time.save({ date: '2026-11-20', seconds: 3600, projectId: 1 }, { company: biz.company.get() });
    expect(entry).toMatchObject({ currency: 'EUR', clientName: 'Ada' });
    const p = biz.proposals.save({ clientId: 1, title: 'Phase 2', issueDate: '2026-11-27', validUntil: '2026-12-27', currency: 'EUR', items: [{ description: 'Build', quantity: 1, unitPrice: 100 }] }, { company: biz.company.get() });
    expect(p.number).toBe('QUO-0001');
    migrate(db); // running again is a no-op
    expect(version(db)).toBe(3);
  });
});
