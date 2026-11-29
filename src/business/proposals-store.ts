import type { Db } from '../database/db';
import { createKeyValueStore } from '../database/kv';
import { atomic } from './atomic';
import { addDays, daysBetween, today } from './dates';
import { formatInvoiceNumber, toMilli } from './invoice-math';
import { cleanPricing, parseItems } from './invoices-store';
import { isCurrency } from './money';
import { MAX_SECTIONS } from './proposal-math';
import { PROPOSAL_STATUSES, type Company, type ProposalRow, type ProposalSection, type ProposalStatus } from './types';
import { day, fail, id, oneOf, optionalId, record, text } from './validate';

const SELECT = `
  SELECT pr.id, pr.number, pr.client_id AS clientId, pr.project_id AS projectId, pr.title, pr.issue_date AS issueDate,
         pr.valid_until AS validUntil, pr.currency, pr.sections, pr.items, pr.discount_type AS discountType,
         pr.discount_value AS discountValue, pr.status, pr.sent_date AS sentDate, pr.decided_date AS decidedDate,
         pr.invoice_id AS invoiceId, pr.subtotal, pr.discount, pr.tax, pr.total, pr.created_at AS createdAt, pr.updated_at AS updatedAt,
         c.name AS clientName, p.name AS projectName, i.number AS invoiceNumber
  FROM biz_proposals pr
  JOIN biz_clients c ON c.id = pr.client_id
  LEFT JOIN biz_projects p ON p.id = pr.project_id
  LEFT JOIN biz_invoices i ON i.id = pr.invoice_id`;
const ORDER = 'ORDER BY pr.issue_date DESC, pr.seq DESC';

/** Highest proposal sequence ever issued, so numbers of deleted proposals are never reused. */
export const PROPOSAL_SEQ_KEY = 'biz.proposalSeq';

type Prefix = Pick<Company, 'proposalPrefix'>;

function parseSections(json: unknown): ProposalSection[] {
  try {
    const value = JSON.parse(String(json));
    return Array.isArray(value) ? value.filter((s) => s && typeof s.heading === 'string' && typeof s.body === 'string') : [];
  } catch {
    return [];
  }
}

const toRow = (r: Record<string, unknown>): ProposalRow => ({
  ...(r as unknown as ProposalRow),
  sections: parseSections(r.sections),
  items: parseItems(r.items),
  discountValue: r.discountType === 'percent' ? Number(r.discountValue) / 1000 : Number(r.discountValue),
});

export function cleanSections(value: unknown): ProposalSection[] {
  if (value == null) return [];
  if (!Array.isArray(value)) fail('Sections must be a list.');
  if (value.length > MAX_SECTIONS) fail(`A proposal can have at most ${MAX_SECTIONS} sections.`);
  return value.map((raw, i) => {
    const s = record(raw);
    return {
      heading: text(s.heading, `Section ${i + 1} heading`, 120, { required: true }),
      body: text(s.body, `Section ${i + 1} text`, 20000, { multiline: true }),
    };
  });
}

/** Validates a proposal's editable fields and derives its totals (minor units). */
export function cleanProposal(input: unknown) {
  const p = record(input);
  const issueDate = day(p.issueDate, 'Issue date', { required: true }) as string;
  const validUntil = day(p.validUntil, 'Valid until', { required: true }) as string;
  if (validUntil < issueDate) fail('The valid-until date is before the issue date.');
  if (!isCurrency(p.currency)) fail('Pick a supported currency.');
  const { items, discountType, discountValue, totals } = cleanPricing(p, 'proposal');
  return {
    clientId: id(p.clientId, 'client'),
    projectId: optionalId(p.projectId, 'project'),
    title: text(p.title, 'Title', 200, { required: true }),
    issueDate,
    validUntil,
    currency: p.currency,
    sections: cleanSections(p.sections),
    items,
    discountType,
    discountValue,
    totals,
  };
}

export function createProposalsStore(db: Db) {
  const kv = createKeyValueStore(db);
  const all = db.prepare(`${SELECT} ${ORDER}`);
  const one = db.prepare(`${SELECT} WHERE pr.id = ?`);
  const forClient = db.prepare(`${SELECT} WHERE pr.client_id = ? ${ORDER}`);
  const forProject = db.prepare(`${SELECT} WHERE pr.project_id = ? ${ORDER}`);
  const forInvoice = db.prepare(`${SELECT} WHERE pr.invoice_id = ?`);
  const maxSeq = db.prepare('SELECT COALESCE(MAX(seq), 0) AS n FROM biz_proposals');
  const numberTaken = db.prepare('SELECT 1 FROM biz_proposals WHERE number = ?');
  const clientExists = db.prepare('SELECT 1 FROM biz_clients WHERE id = ?');
  const projectExists = db.prepare('SELECT 1 FROM biz_projects WHERE id = ?');
  const insert = db.prepare(
    `INSERT INTO biz_proposals (number, seq, client_id, project_id, title, issue_date, valid_until, currency, sections, items, discount_type, discount_value,
       status, subtotal, discount, tax, total, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?)`,
  );
  const update = db.prepare(
    `UPDATE biz_proposals SET client_id = ?, project_id = ?, title = ?, issue_date = ?, valid_until = ?, currency = ?, sections = ?, items = ?,
       discount_type = ?, discount_value = ?, subtotal = ?, discount = ?, tax = ?, total = ?, updated_at = ? WHERE id = ?`,
  );
  const setStatus = db.prepare('UPDATE biz_proposals SET status = ?, sent_date = ?, decided_date = ?, updated_at = ? WHERE id = ?');
  const setInvoice = db.prepare('UPDATE biz_proposals SET invoice_id = ?, updated_at = ? WHERE id = ?');
  const remove = db.prepare('DELETE FROM biz_proposals WHERE id = ?');

  const map = (rows: unknown[]) => (rows as Record<string, unknown>[]).map(toRow);
  const get = (proposalId: unknown): ProposalRow | null => {
    const row = one.get(id(proposalId, 'proposal')) as Record<string, unknown> | undefined;
    return row ? toRow(row) : null;
  };
  const mustGet = (proposalId: unknown): ProposalRow => get(proposalId) ?? fail('That proposal no longer exists.');
  const nextSeq = () => Math.max(kv.get<number>(PROPOSAL_SEQ_KEY, 0) || 0, (maxSeq.get() as { n: number }).n) + 1;

  const checkRefs = (clientId: number, projectId: number | null) => {
    if (!clientExists.get(clientId)) fail('That client no longer exists.');
    if (projectId != null && !projectExists.get(projectId)) fail('That project no longer exists.');
  };
  const pricingValues = (p: ReturnType<typeof cleanProposal>) =>
    [
      JSON.stringify(p.sections),
      JSON.stringify(p.items),
      p.discountType,
      p.discountType === 'percent' ? toMilli(p.discountValue) : p.discountValue,
      p.totals.subtotal,
      p.totals.discount,
      p.totals.tax,
      p.totals.total,
    ] as const;

  const create = (p: ReturnType<typeof cleanProposal>, prefix: string, now: number): ProposalRow =>
    atomic(db, () => {
      checkRefs(p.clientId, p.projectId);
      let seq = nextSeq();
      while (numberTaken.get(formatInvoiceNumber(prefix, seq))) seq++;
      const { lastInsertRowid } = insert.run(formatInvoiceNumber(prefix, seq), seq, p.clientId, p.projectId, p.title, p.issueDate, p.validUntil, p.currency, ...pricingValues(p), now, now);
      kv.set(PROPOSAL_SEQ_KEY, seq);
      return mustGet(Number(lastInsertRowid));
    });

  return {
    list: (): ProposalRow[] => map(all.all()),
    forClient: (clientId: unknown): ProposalRow[] => map(forClient.all(id(clientId, 'client'))),
    forProject: (projectId: unknown): ProposalRow[] => map(forProject.all(id(projectId, 'project'))),
    forInvoice: (invoiceId: unknown): ProposalRow | null => {
      const row = forInvoice.get(id(invoiceId, 'invoice')) as Record<string, unknown> | undefined;
      return row ? toRow(row) : null;
    },
    get,
    mustGet,
    nextNumber: (company: Prefix): { number: string; seq: number } => {
      const seq = nextSeq();
      return { number: formatInvoiceNumber(company.proposalPrefix, seq), seq };
    },
    /** Creates a draft (numbered automatically), or updates the proposal when `input.id` is set. */
    save(input: unknown, opts: { company: Prefix; now?: number }): ProposalRow {
      const now = opts.now ?? Date.now();
      const p = cleanProposal(input);
      const existingId = record(input).id;
      if (existingId == null) return create(p, opts.company.proposalPrefix, now);
      const existing = mustGet(existingId);
      if (existing.status === 'accepted' || existing.status === 'declined') {
        fail(`${existing.number} has been ${existing.status}, so it can't be changed. Move it back to sent first.`);
      }
      checkRefs(p.clientId, p.projectId);
      update.run(p.clientId, p.projectId, p.title, p.issueDate, p.validUntil, p.currency, ...pricingValues(p), now, existing.id);
      return mustGet(existing.id);
    },
    /**
     * Moves a proposal between draft, sent, accepted and declined. Sending records the sent date;
     * an answer records the decided date (and counts as sent). A proposal that has become an
     * invoice stays accepted until that invoice is deleted.
     */
    setStatus(proposalId: unknown, status: unknown, opts: { date?: unknown; now?: number } = {}): ProposalRow {
      const p = mustGet(proposalId);
      const next = oneOf(status, PROPOSAL_STATUSES, 'Status') as ProposalStatus;
      if (p.invoiceId != null && next !== 'accepted') fail(`${p.number} has been turned into ${p.invoiceNumber ?? 'an invoice'}. Delete that invoice first to change its status.`);
      const on = day(opts.date, 'Date') ?? today();
      const sentDate = next === 'draft' ? null : (p.sentDate ?? on);
      const decidedDate = next === 'accepted' || next === 'declined' ? (p.status === next ? p.decidedDate : on) : null;
      setStatus.run(next, sentDate, decidedDate, opts.now ?? Date.now(), p.id);
      return mustGet(p.id);
    },
    /** Copies a proposal as a new draft dated `on`, keeping the same validity window. */
    duplicate(proposalId: unknown, opts: { company: Prefix; on?: string; now?: number }): ProposalRow {
      const src = mustGet(proposalId);
      const on = opts.on ?? today();
      const window = Math.max(0, daysBetween(src.issueDate, src.validUntil));
      const p = cleanProposal({ ...src, issueDate: on, validUntil: addDays(on, window) });
      return create(p, opts.company.proposalPrefix, opts.now ?? Date.now());
    },
    /** Records the invoice an accepted proposal became. */
    linkInvoice(proposalId: number, invoiceId: number, now = Date.now()): void {
      setInvoice.run(invoiceId, now, proposalId);
    },
    remove(proposalId: unknown): void {
      remove.run(mustGet(proposalId).id);
    },
  };
}
export type ProposalsStore = ReturnType<typeof createProposalsStore>;
