import type { DatabaseSync } from 'node:sqlite';
import { transaction } from './transaction';

// Each entry upgrades the schema by one version. Never edit a migration that has shipped:
// add a new one. PRAGMA user_version records how many have run.
const MIGRATIONS: string[] = [
  // 1: everything Jape 0.1 kept in jape.json
  `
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
  `,
  // 2: Business workspace (src/business). Dates are 'YYYY-MM-DD' text, money is integer minor
  // units (cents), timestamps are ms since the epoch. node:sqlite enforces foreign keys.
  `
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
  `,
  // 3: Business time tracking and proposals (quotes). Same conventions as 2.
  `
  ALTER TABLE biz_projects ADD COLUMN hourly_rate INTEGER CHECK (hourly_rate IS NULL OR hourly_rate >= 0); -- minor units per hour, NULL = company default

  CREATE TABLE biz_time_entries (
    id          INTEGER PRIMARY KEY,
    project_id  INTEGER REFERENCES biz_projects (id) ON DELETE SET NULL,
    task_id     INTEGER REFERENCES biz_tasks (id) ON DELETE SET NULL,
    description TEXT NOT NULL DEFAULT '',
    day         TEXT NOT NULL,              -- local day the entry started
    start_at    INTEGER,                    -- ms; NULL for duration-only entries
    end_at      INTEGER,                    -- ms; NULL while running or for duration-only entries
    seconds     INTEGER NOT NULL DEFAULT 0 CHECK (seconds >= 0),
    running     INTEGER NOT NULL DEFAULT 0 CHECK (running IN (0, 1)),
    billable    INTEGER NOT NULL DEFAULT 1 CHECK (billable IN (0, 1)),
    hourly_rate INTEGER NOT NULL DEFAULT 0 CHECK (hourly_rate >= 0), -- minor units of currency per hour
    currency    TEXT NOT NULL,
    invoice_id  INTEGER REFERENCES biz_invoices (id) ON DELETE SET NULL, -- deleting the invoice makes the time unbilled again
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL,
    -- A running timer has a start and no end; a finished entry has a length, and either both times or neither.
    CHECK (
      (running = 1 AND start_at IS NOT NULL AND end_at IS NULL AND seconds = 0 AND invoice_id IS NULL) OR
      (running = 0 AND seconds > 0 AND ((start_at IS NULL AND end_at IS NULL) OR (start_at IS NOT NULL AND end_at > start_at)))
    )
  );
  CREATE INDEX biz_time_by_day ON biz_time_entries (day DESC, start_at DESC);
  CREATE INDEX biz_time_by_project ON biz_time_entries (project_id);
  CREATE INDEX biz_time_by_task ON biz_time_entries (task_id);
  CREATE INDEX biz_time_by_invoice ON biz_time_entries (invoice_id) WHERE invoice_id IS NOT NULL;
  CREATE INDEX biz_time_by_start ON biz_time_entries (start_at) WHERE start_at IS NOT NULL;
  -- At most one timer runs at a time.
  CREATE UNIQUE INDEX biz_time_one_running ON biz_time_entries (running) WHERE running = 1;

  CREATE TABLE biz_proposals (
    id             INTEGER PRIMARY KEY,
    number         TEXT NOT NULL UNIQUE,
    seq            INTEGER NOT NULL,
    client_id      INTEGER NOT NULL REFERENCES biz_clients (id) ON DELETE RESTRICT,
    project_id     INTEGER REFERENCES biz_projects (id) ON DELETE SET NULL,
    title          TEXT NOT NULL,
    issue_date     TEXT NOT NULL,
    valid_until    TEXT NOT NULL,
    currency       TEXT NOT NULL,
    sections       TEXT NOT NULL DEFAULT '[]', -- JSON [{ heading, body }]
    items          TEXT NOT NULL DEFAULT '[]', -- JSON, same shape as biz_invoices.items
    discount_type  TEXT NOT NULL DEFAULT 'none' CHECK (discount_type IN ('none', 'percent', 'amount')),
    discount_value INTEGER NOT NULL DEFAULT 0, -- percent × 1000, or minor units
    status         TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'accepted', 'declined')), -- "expired" is computed
    sent_date      TEXT,
    decided_date   TEXT,
    invoice_id     INTEGER REFERENCES biz_invoices (id) ON DELETE SET NULL, -- the invoice it was converted into
    subtotal       INTEGER NOT NULL DEFAULT 0,
    discount       INTEGER NOT NULL DEFAULT 0,
    tax            INTEGER NOT NULL DEFAULT 0,
    total          INTEGER NOT NULL DEFAULT 0,
    created_at     INTEGER NOT NULL,
    updated_at     INTEGER NOT NULL,
    CHECK (valid_until >= issue_date)
  );
  CREATE INDEX biz_proposals_by_client ON biz_proposals (client_id);
  CREATE INDEX biz_proposals_by_project ON biz_proposals (project_id);
  CREATE INDEX biz_proposals_by_status ON biz_proposals (status, valid_until);
  CREATE UNIQUE INDEX biz_proposals_by_invoice ON biz_proposals (invoice_id) WHERE invoice_id IS NOT NULL;
  `,
];

export const SCHEMA_VERSION = MIGRATIONS.length;

export function migrate(db: DatabaseSync): void {
  const { user_version: current } = db.prepare('PRAGMA user_version').get() as { user_version: number };
  if (current > SCHEMA_VERSION) {
    throw new Error(`Database is from a newer Jape (schema ${current}, this build knows ${SCHEMA_VERSION}).`);
  }
  for (let version = current; version < SCHEMA_VERSION; version++) {
    transaction(db, () => {
      db.exec(MIGRATIONS[version]);
      db.exec(`PRAGMA user_version = ${version + 1}`);
    });
  }
}
