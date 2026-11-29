import type { Db } from '../database/db';
import { transaction } from '../database/transaction';
import { isCurrency } from './money';
import { PROJECT_COLORS, PROJECT_STATUSES, type ProjectLink, type ProjectRow } from './types';
import { color, day, fail, id, minor, oneOf, optionalId, record, text, webUrl } from './validate';

const SELECT = `
  SELECT p.id, p.name, p.client_id AS clientId, p.description, p.color, p.status, p.start_date AS startDate,
         p.deadline, p.budget, p.currency, p.hourly_rate AS hourlyRate, p.links, p.notes, p.created_at AS createdAt, p.updated_at AS updatedAt,
         c.name AS clientName,
         (SELECT COALESCE(SUM(e.seconds), 0) FROM biz_time_entries e WHERE e.project_id = p.id AND e.running = 0) AS trackedSeconds,
         (SELECT COALESCE(SUM(e.seconds), 0) FROM biz_time_entries e WHERE e.project_id = p.id AND e.running = 0 AND e.billable = 1 AND e.invoice_id IS NULL) AS unbilledSeconds,
         (SELECT COUNT(*) FROM biz_tasks t WHERE t.project_id = p.id AND t.done = 0) AS openTasks,
         (SELECT COUNT(*) FROM biz_tasks t WHERE t.project_id = p.id) AS totalTasks,
         (SELECT COUNT(*) FROM biz_invoices i WHERE i.project_id = p.id) AS invoiceCount
  FROM biz_projects p LEFT JOIN biz_clients c ON c.id = p.client_id`;

// Active work first, then by nearest deadline.
const ORDER = `ORDER BY CASE p.status WHEN 'active' THEN 0 WHEN 'planning' THEN 1 WHEN 'on_hold' THEN 2 ELSE 3 END,
  p.deadline IS NULL, p.deadline, p.name COLLATE NOCASE`;

export const MAX_LINKS = 20;

function parseLinks(json: unknown): ProjectLink[] {
  try {
    const value = JSON.parse(String(json));
    return Array.isArray(value) ? value.filter((l) => l && typeof l.url === 'string' && typeof l.label === 'string') : [];
  } catch {
    return [];
  }
}

const toRow = (r: Record<string, unknown>): ProjectRow => ({ ...(r as unknown as ProjectRow), links: parseLinks(r.links) });

export function cleanLinks(value: unknown): ProjectLink[] {
  if (value == null) return [];
  if (!Array.isArray(value)) fail('Links must be a list.');
  if (value.length > MAX_LINKS) fail(`A project can have at most ${MAX_LINKS} links.`);
  return value.map((raw, i) => {
    const l = record(raw);
    const url = webUrl(l.url, `Link ${i + 1}`, { required: true });
    return { label: text(l.label, `Link ${i + 1} label`, 100) || new URL(url).hostname, url };
  });
}

/** Validates the editable fields of a project. */
export function cleanProject(input: unknown, defaultCurrency = 'USD') {
  const p = record(input);
  const currency = p.currency == null || p.currency === '' ? defaultCurrency : p.currency;
  if (!isCurrency(currency)) fail('Pick a supported currency.');
  const startDate = day(p.startDate, 'Start date');
  const deadline = day(p.deadline, 'Deadline');
  if (startDate && deadline && deadline < startDate) fail('The deadline is before the start date.');
  return {
    name: text(p.name, 'Project name', 200, { required: true }),
    clientId: optionalId(p.clientId, 'client'),
    description: text(p.description, 'Description', 2000, { multiline: true }),
    color: color(p.color, PROJECT_COLORS[0]),
    status: oneOf(p.status, PROJECT_STATUSES, 'Status', 'planning'),
    startDate,
    deadline,
    budget: p.budget == null || p.budget === '' ? null : minor(p.budget, 'Budget'),
    currency,
    hourlyRate: p.hourlyRate == null || p.hourlyRate === '' ? null : minor(p.hourlyRate, 'Hourly rate'),
    links: cleanLinks(p.links),
    notes: text(p.notes, 'Notes', 10000, { multiline: true }),
  };
}

export function createProjectsStore(db: Db) {
  const all = db.prepare(`${SELECT} ${ORDER}`);
  const one = db.prepare(`${SELECT} WHERE p.id = ?`);
  const forClient = db.prepare(`${SELECT} WHERE p.client_id = ? ${ORDER}`);
  const clientExists = db.prepare('SELECT 1 FROM biz_clients WHERE id = ?');
  const insert = db.prepare(
    `INSERT INTO biz_projects (name, client_id, description, color, status, start_date, deadline, budget, currency, hourly_rate, links, notes, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const update = db.prepare(
    `UPDATE biz_projects SET name = ?, client_id = ?, description = ?, color = ?, status = ?, start_date = ?, deadline = ?, budget = ?,
     currency = ?, hourly_rate = ?, links = ?, notes = ?, updated_at = ? WHERE id = ?`,
  );
  const countTasks = db.prepare('SELECT COUNT(*) AS n FROM biz_tasks WHERE project_id = ?');
  const countInvoices = db.prepare('SELECT COUNT(*) AS n FROM biz_invoices WHERE project_id = ?');
  const countTime = db.prepare('SELECT COUNT(*) AS n FROM biz_time_entries WHERE project_id = ?');
  const countProposals = db.prepare('SELECT COUNT(*) AS n FROM biz_proposals WHERE project_id = ?');
  const deleteTasks = db.prepare('DELETE FROM biz_tasks WHERE project_id = ?');
  const unlinkInvoices = db.prepare('UPDATE biz_invoices SET project_id = NULL WHERE project_id = ?');
  const remove = db.prepare('DELETE FROM biz_projects WHERE id = ?');

  const get = (projectId: unknown): ProjectRow | null => {
    const row = one.get(id(projectId, 'project')) as Record<string, unknown> | undefined;
    return row ? toRow(row) : null;
  };
  const mustGet = (projectId: unknown): ProjectRow => get(projectId) ?? fail('That project no longer exists.');
  /** What deleting would do, so the UI can say it before asking for confirmation. */
  const impact = (projectId: unknown): { tasks: number; invoices: number; timeEntries: number; proposals: number } => {
    const p = mustGet(projectId);
    const n = (stmt: typeof countTasks) => (stmt.get(p.id) as { n: number }).n;
    return { tasks: n(countTasks), invoices: n(countInvoices), timeEntries: n(countTime), proposals: n(countProposals) };
  };

  return {
    list: (): ProjectRow[] => (all.all() as Record<string, unknown>[]).map(toRow),
    forClient: (clientId: unknown): ProjectRow[] => (forClient.all(id(clientId, 'client')) as Record<string, unknown>[]).map(toRow),
    get,
    mustGet,
    save(input: unknown, opts: { defaultCurrency?: string; now?: number } = {}): ProjectRow {
      const now = opts.now ?? Date.now();
      const p = cleanProject(input, opts.defaultCurrency);
      if (p.clientId != null && !clientExists.get(p.clientId)) fail('That client no longer exists.');
      const values = [p.name, p.clientId, p.description, p.color, p.status, p.startDate, p.deadline, p.budget, p.currency, p.hourlyRate, JSON.stringify(p.links), p.notes] as const;
      const existing = record(input).id;
      if (existing != null) {
        mustGet(existing);
        update.run(...values, now, existing as number);
        return mustGet(existing);
      }
      const { lastInsertRowid } = insert.run(...values, now, now);
      return mustGet(Number(lastInsertRowid));
    },
    impact,
    /**
     * Deletes a project and its tasks. Its invoices, proposals and time entries are kept, unlinked
     * from the project (the foreign keys set them to NULL).
     */
    remove(projectId: unknown): { deletedTasks: number; unlinkedInvoices: number } {
      const p = mustGet(projectId);
      return transaction(db, () => {
        const { tasks, invoices } = impact(p.id);
        deleteTasks.run(p.id);
        unlinkInvoices.run(p.id);
        remove.run(p.id);
        return { deletedTasks: tasks, unlinkedInvoices: invoices };
      });
    },
  };
}
export type ProjectsStore = ReturnType<typeof createProjectsStore>;
