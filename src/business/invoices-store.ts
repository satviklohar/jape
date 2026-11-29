import type { Db } from '../database/db';
import { createKeyValueStore } from '../database/kv';
import { atomic } from './atomic';
import { addDays, daysBetween, today } from './dates';
import { computeTotals, formatInvoiceNumber, toMilli } from './invoice-math';
import { isCurrency, MAX_MINOR } from './money';
import { DISCOUNT_TYPES, INVOICE_STATUSES, type Company, type InvoiceItem, type InvoiceRow, type InvoiceStatus } from './types';
import { day, decimal, fail, id, minor, oneOf, optionalId, record, text } from './validate';

const SELECT = `
  SELECT i.id, i.number, i.client_id AS clientId, i.project_id AS projectId, i.issue_date AS issueDate, i.due_date AS dueDate,
         i.currency, i.items, i.discount_type AS discountType, i.discount_value AS discountValue, i.notes, i.terms, i.status,
         i.sent_date AS sentDate, i.paid_date AS paidDate, i.subtotal, i.discount, i.tax, i.total,
         i.created_at AS createdAt, i.updated_at AS updatedAt,
         c.name AS clientName, p.name AS projectName,
         (SELECT COUNT(*) FROM biz_time_entries t WHERE t.invoice_id = i.id) AS timeEntryCount,
         (SELECT pr.id FROM biz_proposals pr WHERE pr.invoice_id = i.id) AS proposalId,
         (SELECT pr.number FROM biz_proposals pr WHERE pr.invoice_id = i.id) AS proposalNumber
  FROM biz_invoices i JOIN biz_clients c ON c.id = i.client_id LEFT JOIN biz_projects p ON p.id = i.project_id`;
const ORDER = 'ORDER BY i.issue_date DESC, i.seq DESC';

export const MAX_ITEMS = 100;
/** Highest invoice sequence ever issued, so numbers of deleted invoices are never reused. */
export const SEQ_KEY = 'biz.invoiceSeq';

const toRow = (r: Record<string, unknown>): InvoiceRow => ({
  ...(r as unknown as InvoiceRow),
  items: parseItems(r.items),
  // Percent discounts are stored ×1000 so the column stays an integer.
  discountValue: r.discountType === 'percent' ? Number(r.discountValue) / 1000 : Number(r.discountValue),
});

export function cleanItems(value: unknown, what = 'An invoice'): InvoiceItem[] {
  if (!Array.isArray(value) || value.length === 0) fail('Add at least one line item.');
  if (value.length > MAX_ITEMS) fail(`${what} can have at most ${MAX_ITEMS} line items.`);
  return value.map((raw, i) => {
    const it = record(raw);
    const n = `Line ${i + 1}`;
    return {
      description: text(it.description, `${n} description`, 500, { required: true, multiline: true }),
      quantity: decimal(it.quantity, `${n} quantity`, { min: 0.001, max: 1_000_000 }),
      unitPrice: minor(it.unitPrice, `${n} unit price`),
      taxRate: decimal(it.taxRate ?? 0, `${n} tax %`, { min: 0, max: 100 }),
    };
  });
}

/** Line items and discount (shared by invoices and proposals), with the totals they add up to. */
export function cleanPricing(input: Record<string, unknown>, what: 'invoice' | 'proposal' = 'invoice') {
  const items = cleanItems(input.items, what === 'invoice' ? 'An invoice' : 'A proposal');
  const discountType = oneOf(input.discountType, DISCOUNT_TYPES, 'Discount type', 'none');
  const discountValue =
    discountType === 'percent'
      ? decimal(input.discountValue, 'Discount %', { min: 0, max: 100 })
      : discountType === 'amount'
        ? minor(input.discountValue, 'Discount')
        : 0;
  const totals = computeTotals(items, discountType, discountValue);
  if (totals.total > MAX_MINOR || totals.subtotal > MAX_MINOR) fail(`This ${what} total is too large.`);
  return { items, discountType, discountValue, totals };
}

/** Items stored as JSON (invoices and proposals). A damaged value reads as no items. */
export function parseItems(json: unknown): InvoiceItem[] {
  try {
    const value = JSON.parse(String(json));
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

/** Validates an invoice's editable fields and derives its totals (minor units). */
export function cleanInvoice(input: unknown) {
  const inv = record(input);
  const issueDate = day(inv.issueDate, 'Issue date', { required: true }) as string;
  const dueDate = day(inv.dueDate, 'Due date', { required: true }) as string;
  if (dueDate < issueDate) fail('The due date is before the issue date.');
  if (!isCurrency(inv.currency)) fail('Pick a supported currency.');
  const { items, discountType, discountValue, totals } = cleanPricing(inv);
  return {
    clientId: id(inv.clientId, 'client'),
    projectId: optionalId(inv.projectId, 'project'),
    issueDate,
    dueDate,
    currency: inv.currency,
    items,
    discountType,
    discountValue,
    notes: text(inv.notes, 'Notes', 5000, { multiline: true }),
    terms: text(inv.terms, 'Payment terms', 2000, { multiline: true }),
    totals,
  };
}

export function createInvoicesStore(db: Db) {
  const kv = createKeyValueStore(db);
  const all = db.prepare(`${SELECT} ${ORDER}`);
  const one = db.prepare(`${SELECT} WHERE i.id = ?`);
  const forClient = db.prepare(`${SELECT} WHERE i.client_id = ? ${ORDER}`);
  const forProject = db.prepare(`${SELECT} WHERE i.project_id = ? ${ORDER}`);
  const maxSeq = db.prepare('SELECT COALESCE(MAX(seq), 0) AS n FROM biz_invoices');
  const numberTaken = db.prepare('SELECT 1 FROM biz_invoices WHERE number = ?');
  const clientExists = db.prepare('SELECT 1 FROM biz_clients WHERE id = ?');
  const projectExists = db.prepare('SELECT 1 FROM biz_projects WHERE id = ?');
  const insert = db.prepare(
    `INSERT INTO biz_invoices (number, seq, client_id, project_id, issue_date, due_date, currency, items, discount_type, discount_value,
       notes, terms, status, subtotal, discount, tax, total, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?)`,
  );
  const update = db.prepare(
    `UPDATE biz_invoices SET client_id = ?, project_id = ?, issue_date = ?, due_date = ?, currency = ?, items = ?, discount_type = ?,
       discount_value = ?, notes = ?, terms = ?, subtotal = ?, discount = ?, tax = ?, total = ?, updated_at = ? WHERE id = ?`,
  );
  const setStatus = db.prepare('UPDATE biz_invoices SET status = ?, sent_date = ?, paid_date = ?, updated_at = ? WHERE id = ?');
  const remove = db.prepare('DELETE FROM biz_invoices WHERE id = ?');

  const map = (rows: unknown[]) => (rows as Record<string, unknown>[]).map(toRow);
  const get = (invoiceId: unknown): InvoiceRow | null => {
    const row = one.get(id(invoiceId, 'invoice')) as Record<string, unknown> | undefined;
    return row ? toRow(row) : null;
  };
  const mustGet = (invoiceId: unknown): InvoiceRow => get(invoiceId) ?? fail('That invoice no longer exists.');
  const nextSeq = () => Math.max(kv.get<number>(SEQ_KEY, 0) || 0, (maxSeq.get() as { n: number }).n) + 1;

  const checkRefs = (clientId: number, projectId: number | null) => {
    if (!clientExists.get(clientId)) fail('That client no longer exists.');
    if (projectId != null && !projectExists.get(projectId)) fail('That project no longer exists.');
  };

  /** Inserts a validated invoice as a new draft with the next number. */
  const create = (inv: ReturnType<typeof cleanInvoice>, prefix: string, now: number): InvoiceRow =>
    atomic(db, () => {
      checkRefs(inv.clientId, inv.projectId);
      let seq = nextSeq();
      while (numberTaken.get(formatInvoiceNumber(prefix, seq))) seq++;
      const { lastInsertRowid } = insert.run(
        formatInvoiceNumber(prefix, seq),
        seq,
        inv.clientId,
        inv.projectId,
        inv.issueDate,
        inv.dueDate,
        inv.currency,
        JSON.stringify(inv.items),
        inv.discountType,
        inv.discountType === 'percent' ? toMilli(inv.discountValue) : inv.discountValue,
        inv.notes,
        inv.terms,
        inv.totals.subtotal,
        inv.totals.discount,
        inv.totals.tax,
        inv.totals.total,
        now,
        now,
      );
      kv.set(SEQ_KEY, seq);
      return mustGet(Number(lastInsertRowid));
    });

  return {
    list: (): InvoiceRow[] => map(all.all()),
    forClient: (clientId: unknown): InvoiceRow[] => map(forClient.all(id(clientId, 'client'))),
    forProject: (projectId: unknown): InvoiceRow[] => map(forProject.all(id(projectId, 'project'))),
    get,
    mustGet,
    /** The number the next new invoice will get. */
    nextNumber: (company: Pick<Company, 'invoicePrefix'>): { number: string; seq: number } => {
      const seq = nextSeq();
      return { number: formatInvoiceNumber(company.invoicePrefix, seq), seq };
    },
    /** Creates a draft (numbered automatically), or updates the invoice when `input.id` is set. */
    save(input: unknown, opts: { company: Pick<Company, 'invoicePrefix'>; now?: number }): InvoiceRow {
      const now = opts.now ?? Date.now();
      const inv = cleanInvoice(input);
      const existingId = record(input).id;
      if (existingId == null) return create(inv, opts.company.invoicePrefix, now);
      const existing = mustGet(existingId);
      if (existing.status === 'paid') fail(`${existing.number} is paid, so it can't be changed. Mark it as unpaid first.`);
      checkRefs(inv.clientId, inv.projectId);
      update.run(
        inv.clientId,
        inv.projectId,
        inv.issueDate,
        inv.dueDate,
        inv.currency,
        JSON.stringify(inv.items),
        inv.discountType,
        inv.discountType === 'percent' ? toMilli(inv.discountValue) : inv.discountValue,
        inv.notes,
        inv.terms,
        inv.totals.subtotal,
        inv.totals.discount,
        inv.totals.tax,
        inv.totals.total,
        now,
        existing.id,
      );
      return mustGet(existing.id);
    },
    /**
     * Moves an invoice between draft, sent and paid. Sending records the sent date (kept if it was
     * sent before); paying records the paid date; going back to draft clears both.
     */
    setStatus(invoiceId: unknown, status: unknown, opts: { date?: unknown; now?: number } = {}): InvoiceRow {
      const inv = mustGet(invoiceId);
      const next = oneOf(status, INVOICE_STATUSES, 'Status') as InvoiceStatus;
      const on = day(opts.date, 'Date') ?? today();
      const sentDate = next === 'draft' ? null : (inv.sentDate ?? (next === 'sent' ? on : null));
      const paidDate = next === 'paid' ? on : null;
      setStatus.run(next, sentDate, paidDate, opts.now ?? Date.now(), inv.id);
      return mustGet(inv.id);
    },
    /** Copies an invoice as a new draft dated `on`, keeping the same payment window. */
    duplicate(invoiceId: unknown, opts: { company: Pick<Company, 'invoicePrefix'>; on?: string; now?: number }): InvoiceRow {
      const src = mustGet(invoiceId);
      const on = opts.on ?? today();
      const window = Math.max(0, daysBetween(src.issueDate, src.dueDate));
      const inv = cleanInvoice({ ...src, issueDate: on, dueDate: addDays(on, window) });
      return create(inv, opts.company.invoicePrefix, opts.now ?? Date.now());
    },
    remove(invoiceId: unknown): void {
      remove.run(mustGet(invoiceId).id);
    },
  };
}
export type InvoicesStore = ReturnType<typeof createInvoicesStore>;
