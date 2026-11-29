import type { Db } from '../database/db';
import { transaction } from '../database/transaction';
import { today } from './dates';
import { CLIENT_STATUSES, LOG_KINDS, type ClientLogEntry, type ClientRow } from './types';
import { day, email, fail, id, oneOf, phone, record, text, webUrl } from './validate';

const SELECT = `
  SELECT c.id, c.name, c.company, c.email, c.phone, c.website, c.status, c.follow_up AS followUp, c.notes,
         c.created_at AS createdAt, c.updated_at AS updatedAt,
         (SELECT MAX(day) FROM biz_client_log l WHERE l.client_id = c.id) AS lastContact,
         (SELECT COUNT(*) FROM biz_projects p WHERE p.client_id = c.id) AS projectCount,
         (SELECT COUNT(*) FROM biz_invoices i WHERE i.client_id = c.id) AS invoiceCount
  FROM biz_clients c`;

const toRow = (r: Record<string, unknown>): ClientRow => ({ ...(r as unknown as ClientRow) });

/** Validates the editable fields of a client. */
export function cleanClient(input: unknown) {
  const c = record(input);
  return {
    name: text(c.name, 'Name', 200, { required: true }),
    company: text(c.company, 'Company', 200),
    email: email(c.email),
    phone: phone(c.phone),
    website: webUrl(c.website),
    status: oneOf(c.status, CLIENT_STATUSES, 'Status', 'lead'),
    followUp: day(c.followUp, 'Follow-up date'),
    notes: text(c.notes, 'Notes', 10000, { multiline: true }),
  };
}

export function cleanLogEntry(input: unknown) {
  const e = record(input);
  return {
    date: day(e.date, 'Date', { required: true }) as string,
    kind: oneOf(e.kind, LOG_KINDS, 'Type', 'note'),
    text: text(e.text, 'Entry', 5000, { required: true, multiline: true }),
  };
}

export function createClientsStore(db: Db) {
  const all = db.prepare(`${SELECT} ORDER BY c.name COLLATE NOCASE, c.id`);
  const one = db.prepare(`${SELECT} WHERE c.id = ?`);
  const insert = db.prepare(
    `INSERT INTO biz_clients (name, company, email, phone, website, status, follow_up, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const update = db.prepare(
    `UPDATE biz_clients SET name = ?, company = ?, email = ?, phone = ?, website = ?, status = ?, follow_up = ?, notes = ?, updated_at = ? WHERE id = ?`,
  );
  const invoiceCount = db.prepare('SELECT COUNT(*) AS n FROM biz_invoices WHERE client_id = ?');
  const projectCount = db.prepare('SELECT COUNT(*) AS n FROM biz_projects WHERE client_id = ?');
  const proposalCount = db.prepare('SELECT COUNT(*) AS n FROM biz_proposals WHERE client_id = ?');
  const unlinkProjects = db.prepare('UPDATE biz_projects SET client_id = NULL WHERE client_id = ?');
  const remove = db.prepare('DELETE FROM biz_clients WHERE id = ?');
  const logFor = db.prepare(
    'SELECT id, client_id AS clientId, day AS date, kind, text, created_at AS createdAt FROM biz_client_log WHERE client_id = ? ORDER BY day DESC, id DESC',
  );
  const addLog = db.prepare('INSERT INTO biz_client_log (client_id, day, kind, text, created_at) VALUES (?, ?, ?, ?, ?)');
  const removeLog = db.prepare('DELETE FROM biz_client_log WHERE id = ?');
  const touch = db.prepare('UPDATE biz_clients SET updated_at = ? WHERE id = ?');

  const get = (clientId: unknown): ClientRow | null => {
    const row = one.get(id(clientId, 'client')) as Record<string, unknown> | undefined;
    return row ? toRow(row) : null;
  };
  const mustGet = (clientId: unknown): ClientRow => get(clientId) ?? fail('That client no longer exists.');
  const log = (clientId: unknown): ClientLogEntry[] =>
    (logFor.all(id(clientId, 'client')) as Record<string, unknown>[]).map((r) => ({ ...(r as unknown as ClientLogEntry) }));

  return {
    list: (): ClientRow[] => (all.all() as Record<string, unknown>[]).map(toRow),
    get,
    mustGet,
    /** Creates a client, or updates one when `input.id` is set. Returns the saved row. */
    save(input: unknown, now = Date.now()): ClientRow {
      const c = cleanClient(input);
      const values = [c.name, c.company, c.email, c.phone, c.website, c.status, c.followUp, c.notes] as const;
      const existing = record(input).id;
      if (existing != null) {
        mustGet(existing);
        update.run(...values, now, existing as number);
        return mustGet(existing);
      }
      const { lastInsertRowid } = insert.run(...values, now, now);
      return mustGet(Number(lastInsertRowid));
    },
    /**
     * Deletes a client and its communication log. Projects stay but lose their client. A client
     * with invoices can't be deleted: invoices are financial records and must keep their client.
     */
    remove(clientId: unknown): { unlinkedProjects: number } {
      const client = mustGet(clientId);
      const { n: invoices } = invoiceCount.get(client.id) as { n: number };
      if (invoices > 0) {
        fail(`${client.name} has ${invoices} invoice${invoices === 1 ? '' : 's'}. Invoices are financial records, so delete those invoices first or mark the client as "past" instead.`);
      }
      const { n: proposals } = proposalCount.get(client.id) as { n: number };
      if (proposals > 0) {
        fail(`${client.name} has ${proposals} proposal${proposals === 1 ? '' : 's'}. Delete those proposals first, or mark the client as "past" instead.`);
      }
      return transaction(db, () => {
        const { n: unlinkedProjects } = projectCount.get(client.id) as { n: number };
        unlinkProjects.run(client.id);
        remove.run(client.id);
        return { unlinkedProjects };
      });
    },
    log,
    addLog(clientId: unknown, input: unknown, now = Date.now()): ClientLogEntry[] {
      const client = mustGet(clientId);
      const e = cleanLogEntry({ date: today(), ...record(input) });
      addLog.run(client.id, e.date, e.kind, e.text, now);
      touch.run(now, client.id);
      return log(client.id);
    },
    removeLog(entryId: unknown): void {
      removeLog.run(id(entryId, 'entry'));
    },
  };
}
export type ClientsStore = ReturnType<typeof createClientsStore>;
