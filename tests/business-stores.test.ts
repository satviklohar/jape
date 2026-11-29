import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { createBusiness } from '../src/business/business';
import { cleanCompany, DEFAULT_COMPANY } from '../src/business/company-store';
import { SEQ_KEY } from '../src/business/invoices-store';
import { migrate, SCHEMA_VERSION } from '../src/database/migrations';
import { memoryDb } from './helpers';

const setup = () => {
  const { db, kv } = memoryDb();
  return { db, kv, biz: createBusiness(db) };
};
const item = (over: Record<string, unknown> = {}) => ({ description: 'Work', quantity: 1, unitPrice: 10000, taxRate: 0, ...over });
const invoiceInput = (clientId: number, over: Record<string, unknown> = {}) => ({
  clientId,
  issueDate: '2026-11-01',
  dueDate: '2026-11-15',
  currency: 'USD',
  items: [item()],
  ...over,
});
const company = { invoicePrefix: 'INV-' };

describe('business migration', () => {
  it('creates the business tables on a fresh database', () => {
    const db = new DatabaseSync(':memory:');
    migrate(db);
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(2);
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'biz_%' ORDER BY name").all() as { name: string }[]).map((t) => t.name);
    expect(tables).toEqual(['biz_client_log', 'biz_clients', 'biz_invoices', 'biz_projects', 'biz_proposals', 'biz_tasks', 'biz_time_entries']);
    expect((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(SCHEMA_VERSION);
    expect((db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys).toBe(1);
  });

  it('applies on top of migration 1 and keeps existing data', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(`CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE bookmarks (url TEXT PRIMARY KEY, title TEXT NOT NULL, favicon TEXT, added_at INTEGER NOT NULL);
      CREATE TABLE history (id INTEGER PRIMARY KEY, url TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', favicon TEXT, visited_at INTEGER NOT NULL);
      CREATE TABLE notes (host TEXT PRIMARY KEY, text TEXT NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE site_time (day TEXT NOT NULL, host TEXT NOT NULL, seconds REAL NOT NULL, PRIMARY KEY (day, host));
      INSERT INTO bookmarks VALUES ('https://a.com', 'A', NULL, 1);
      PRAGMA user_version = 1;`);
    migrate(db);
    expect((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(SCHEMA_VERSION);
    expect(db.prepare('SELECT COUNT(*) AS n FROM bookmarks').get()).toEqual({ n: 1 });
    expect(createBusiness(db).clients.list()).toEqual([]);
  });
});

describe('company details', () => {
  it('has defaults and validates', () => {
    const { biz } = setup();
    expect(biz.company.get()).toEqual(DEFAULT_COMPANY);
    expect(biz.company.isSet()).toBe(false);
    const saved = biz.company.set({ ...DEFAULT_COMPANY, name: ' Studio ', website: 'studio.dev', invoicePrefix: 'S-', defaultCurrency: 'EUR' });
    expect(saved).toMatchObject({ name: 'Studio', website: 'https://studio.dev/', invoicePrefix: 'S-', defaultCurrency: 'EUR' });
    expect(biz.company.get().name).toBe('Studio');
    expect(biz.company.isSet()).toBe(true);
    expect(() => cleanCompany({ ...DEFAULT_COMPANY, defaultCurrency: 'XYZ' })).toThrow(/currency/);
    expect(() => cleanCompany({ ...DEFAULT_COMPANY, invoicePrefix: '<x>' })).toThrow(/prefix/);
    expect(() => cleanCompany({ ...DEFAULT_COMPANY, email: 'nope' })).toThrow(/email/);
    expect(() => cleanCompany({ ...DEFAULT_COMPANY, website: 'javascript:alert(1)' })).toThrow(/http/);
  });

  it('falls back to defaults when the stored value is corrupt', () => {
    const { biz, kv } = setup();
    kv.set('biz.company', { defaultCurrency: 42 });
    expect(biz.company.get()).toEqual(DEFAULT_COMPANY);
  });
});

describe('clients', () => {
  it('creates, updates, lists and validates', () => {
    const { biz } = setup();
    const c = biz.clients.save({ name: '  Ada  ', email: 'ada@example.com', website: 'example.com', status: 'active', followUp: '2026-12-01' }, 5);
    expect(c).toMatchObject({ name: 'Ada', website: 'https://example.com/', status: 'active', followUp: '2026-12-01', createdAt: 5, lastContact: null, invoiceCount: 0 });
    const u = biz.clients.save({ id: c.id, name: 'Ada L', status: 'past' }, 9);
    expect(u).toMatchObject({ name: 'Ada L', status: 'past', email: '', followUp: null, createdAt: 5, updatedAt: 9 });
    biz.clients.save({ name: 'bob' });
    expect(biz.clients.list().map((x) => x.name)).toEqual(['Ada L', 'bob']);

    expect(() => biz.clients.save({ name: '' })).toThrow(/Name is required/);
    expect(() => biz.clients.save({ name: 'x'.repeat(201) })).toThrow(/too long/);
    expect(() => biz.clients.save({ name: 'A', email: 'not-an-email' })).toThrow(/email/);
    expect(() => biz.clients.save({ name: 'A', website: 'javascript:alert(1)' })).toThrow(/http/);
    expect(() => biz.clients.save({ name: 'A', website: 'file:///etc/passwd' })).toThrow(/http/);
    expect(() => biz.clients.save({ name: 'A', status: 'vip' })).toThrow(/Status/);
    expect(() => biz.clients.save({ name: 'A', followUp: '2026-02-30' })).toThrow(/valid date/);
    expect(() => biz.clients.save({ name: 'A', phone: '<script>' })).toThrow(/Phone/);
    expect(() => biz.clients.save({ id: 999, name: 'A' })).toThrow(/no longer exists/);
    expect(() => biz.clients.save({ id: 'drop table', name: 'A' })).toThrow(/Invalid client/);
    expect(() => biz.clients.save(null)).toThrow(/Invalid data/);
  });

  it('keeps a communication log, newest first', () => {
    const { biz } = setup();
    const c = biz.clients.save({ name: 'Ada' });
    biz.clients.addLog(c.id, { date: '2026-11-01', kind: 'call', text: 'Intro call' });
    const log = biz.clients.addLog(c.id, { date: '2026-11-20', kind: 'email', text: 'Sent proposal' });
    expect(log.map((e) => [e.date, e.kind, e.text])).toEqual([
      ['2026-11-20', 'email', 'Sent proposal'],
      ['2026-11-01', 'call', 'Intro call'],
    ]);
    expect(biz.clients.get(c.id)?.lastContact).toBe('2026-11-20');
    expect(() => biz.clients.addLog(c.id, { date: '2026-11-01', kind: 'fax', text: 'x' })).toThrow(/Type/);
    expect(() => biz.clients.addLog(c.id, { date: '2026-11-01', kind: 'note', text: ' ' })).toThrow(/required/);
    biz.clients.removeLog(log[0].id);
    expect(biz.clients.log(c.id)).toHaveLength(1);
  });

  it('deletes a client with its log, unlinking projects, but refuses while it has invoices', () => {
    const { biz } = setup();
    const c = biz.clients.save({ name: 'Ada' });
    biz.clients.addLog(c.id, { date: '2026-11-01', text: 'hello' });
    const p = biz.projects.save({ name: 'Site', clientId: c.id });
    const inv = biz.invoices.save(invoiceInput(c.id), { company });
    expect(() => biz.clients.remove(c.id)).toThrow(/has 1 invoice/);
    biz.invoices.remove(inv.id);
    expect(biz.clients.remove(c.id)).toEqual({ unlinkedProjects: 1 });
    expect(biz.clients.list()).toEqual([]);
    expect(biz.projects.get(p.id)?.clientId).toBeNull();
  });
});

describe('projects', () => {
  it('creates with links and budget, and validates', () => {
    const { biz } = setup();
    const c = biz.clients.save({ name: 'Ada' });
    const p = biz.projects.save(
      { name: 'Website', clientId: c.id, status: 'active', budget: 500000, deadline: '2026-12-31', startDate: '2026-11-01', links: [{ label: '', url: 'figma.com/file/1' }, { label: 'Repo', url: 'https://github.com/x' }] },
      { defaultCurrency: 'EUR' },
    );
    expect(p).toMatchObject({ name: 'Website', clientName: 'Ada', currency: 'EUR', budget: 500000, color: '#6366f1', openTasks: 0 });
    expect(p.links).toEqual([
      { label: 'figma.com', url: 'https://figma.com/file/1' },
      { label: 'Repo', url: 'https://github.com/x' },
    ]);
    const u = biz.projects.save({ ...p, status: 'done', budget: null, color: '#22C55E' });
    expect(u).toMatchObject({ status: 'done', budget: null, color: '#22c55e', currency: 'EUR' });

    expect(() => biz.projects.save({ name: '' })).toThrow(/required/);
    expect(() => biz.projects.save({ name: 'X', clientId: 999 })).toThrow(/client no longer exists/);
    expect(() => biz.projects.save({ name: 'X', status: 'paused' })).toThrow(/Status/);
    expect(() => biz.projects.save({ name: 'X', color: 'red' })).toThrow(/Colour/);
    expect(() => biz.projects.save({ name: 'X', budget: 10.5 })).toThrow(/Budget/);
    expect(() => biz.projects.save({ name: 'X', currency: 'BTC' })).toThrow(/currency/);
    expect(() => biz.projects.save({ name: 'X', startDate: '2026-12-01', deadline: '2026-11-01' })).toThrow(/before the start/);
    expect(() => biz.projects.save({ name: 'X', links: [{ label: 'x', url: 'javascript:alert(1)' }] })).toThrow(/http/);
    expect(() => biz.projects.save({ name: 'X', links: Array.from({ length: 21 }, () => ({ url: 'https://a.com' })) })).toThrow(/at most 20/);
  });

  it('deletes a project and its tasks, keeping its invoices', () => {
    const { biz } = setup();
    const c = biz.clients.save({ name: 'Ada' });
    const p = biz.projects.save({ name: 'Site', clientId: c.id });
    biz.tasks.save({ title: 'One', projectId: p.id });
    biz.tasks.save({ title: 'Two', projectId: p.id });
    biz.tasks.save({ title: 'Loose' });
    const inv = biz.invoices.save(invoiceInput(c.id, { projectId: p.id }), { company });
    expect(biz.projectDetail(p.id).tasks).toHaveLength(2);
    expect(biz.projectDetail(p.id).invoices.map((i) => i.id)).toEqual([inv.id]);
    expect(biz.projects.impact(p.id)).toEqual({ tasks: 2, invoices: 1, timeEntries: 0, proposals: 0 });
    expect(biz.projects.remove(p.id)).toEqual({ deletedTasks: 2, unlinkedInvoices: 1 });
    expect(biz.tasks.list().map((t) => t.title)).toEqual(['Loose']);
    expect(biz.invoices.get(inv.id)?.projectId).toBeNull();
  });
});

describe('tasks', () => {
  it('adds, toggles, orders and validates', () => {
    const { biz } = setup();
    const p = biz.projects.save({ name: 'Site', color: '#ef4444' });
    const a = biz.tasks.save({ title: 'Later', dueDate: '2026-12-10' }, 1);
    const b = biz.tasks.save({ title: 'Soon', dueDate: '2026-11-28', projectId: p.id, priority: 'high' }, 2);
    biz.tasks.save({ title: 'Someday' }, 3);
    expect(biz.tasks.list().map((t) => t.title)).toEqual(['Soon', 'Later', 'Someday']);
    expect(biz.tasks.get(b.id)).toMatchObject({ projectName: 'Site', projectColor: '#ef4444', done: false, doneAt: null });
    expect(biz.tasks.setDone(b.id, true, 50)).toMatchObject({ done: true, doneAt: 50 });
    expect(biz.tasks.setDone(b.id, true, 60).doneAt).toBe(50); // keeps when it was finished
    expect(biz.tasks.list().map((t) => t.title)).toEqual(['Later', 'Someday', 'Soon']);
    expect(biz.tasks.setDone(b.id, false)).toMatchObject({ done: false, doneAt: null });
    expect(biz.tasks.save({ id: a.id, title: 'Renamed', priority: 'low' }).title).toBe('Renamed');
    biz.tasks.remove(a.id);
    expect(biz.tasks.list()).toHaveLength(2);

    expect(() => biz.tasks.save({ title: ' ' })).toThrow(/required/);
    expect(() => biz.tasks.save({ title: 'x', priority: 'urgent' })).toThrow(/Priority/);
    expect(() => biz.tasks.save({ title: 'x', projectId: 404 })).toThrow(/project no longer exists/);
    expect(() => biz.tasks.save({ title: 'x', dueDate: 'tomorrow' })).toThrow(/valid date/);
    expect(() => biz.tasks.setDone(-1, true)).toThrow(/Invalid task/);
  });
});

describe('invoices', () => {
  it('numbers invoices and never reuses a number', () => {
    const { biz, kv } = setup();
    const c = biz.clients.save({ name: 'Ada' });
    expect(biz.invoices.nextNumber(company)).toEqual({ number: 'INV-0001', seq: 1 });
    const a = biz.invoices.save(invoiceInput(c.id), { company });
    const b = biz.invoices.save(invoiceInput(c.id), { company });
    expect([a.number, b.number]).toEqual(['INV-0001', 'INV-0002']);
    biz.invoices.remove(b.id);
    expect(kv.get(SEQ_KEY, 0)).toBe(2);
    expect(biz.invoices.save(invoiceInput(c.id), { company }).number).toBe('INV-0003');
    expect(biz.invoices.save(invoiceInput(c.id), { company: { invoicePrefix: '2026-' } }).number).toBe('2026-0004');
  });

  it('stores totals in minor units and round-trips items and discounts', () => {
    const { biz } = setup();
    const c = biz.clients.save({ name: 'Ada' });
    const inv = biz.invoices.save(
      invoiceInput(c.id, {
        currency: 'GBP',
        items: [item({ quantity: 2.5, unitPrice: 4000, taxRate: 20 }), item({ description: 'Hosting', unitPrice: 1999, taxRate: 0 })],
        discountType: 'percent',
        discountValue: 12.5,
        notes: 'Thanks!',
      }),
      { company },
    );
    // subtotal 100.00 + 19.99 = 119.99; discount 12.5% = 15.00 (14.99875); taxed line share ≈ 12.50 → tax 17.50
    expect(inv).toMatchObject({ currency: 'GBP', subtotal: 11999, discount: 1500, discountType: 'percent', discountValue: 12.5, status: 'draft', clientName: 'Ada' });
    expect(inv.tax).toBe(1750);
    expect(inv.total).toBe(11999 - 1500 + 1750);
    expect(inv.items[0]).toEqual({ description: 'Work', quantity: 2.5, unitPrice: 4000, taxRate: 20 });
    const fixed = biz.invoices.save({ ...inv, discountType: 'amount', discountValue: 999 }, { company });
    expect(fixed).toMatchObject({ discountType: 'amount', discountValue: 999, discount: 999, number: inv.number });
  });

  it('validates every field', () => {
    const { biz } = setup();
    const c = biz.clients.save({ name: 'Ada' });
    const bad = (over: Record<string, unknown>) => () => biz.invoices.save(invoiceInput(c.id, over), { company });
    expect(bad({ clientId: null })).toThrow(/Invalid client/);
    expect(bad({ clientId: 999 })).toThrow(/client no longer exists/);
    expect(bad({ projectId: 999 })).toThrow(/project no longer exists/);
    expect(bad({ issueDate: '' })).toThrow(/Issue date is required/);
    expect(bad({ dueDate: '2026-10-01' })).toThrow(/before the issue date/);
    expect(bad({ currency: 'DOGE' })).toThrow(/currency/);
    expect(bad({ items: [] })).toThrow(/at least one line/);
    expect(bad({ items: [item({ description: '' })] })).toThrow(/Line 1 description is required/);
    expect(bad({ items: [item({ quantity: 0 })] })).toThrow(/quantity/);
    expect(bad({ items: [item({ quantity: 1.2345 })] })).toThrow(/decimal places/);
    expect(bad({ items: [item({ unitPrice: 9.99 })] })).toThrow(/unit price/);
    expect(bad({ items: [item({ unitPrice: -100 })] })).toThrow(/unit price/);
    expect(bad({ items: [item({ taxRate: 101 })] })).toThrow(/tax/);
    expect(bad({ discountType: 'percent', discountValue: 150 })).toThrow(/Discount/);
    expect(bad({ discountType: 'bogus' })).toThrow(/Discount type/);
    expect(bad({ items: [item({ unitPrice: 1e12, quantity: 1000 })] })).toThrow(/too large/);
  });

  it('moves through draft → sent → paid, locks paid invoices, and duplicates', () => {
    const { biz } = setup();
    const c = biz.clients.save({ name: 'Ada' });
    const inv = biz.invoices.save(invoiceInput(c.id), { company });
    const sent = biz.invoices.setStatus(inv.id, 'sent', { date: '2026-11-02' });
    expect(sent).toMatchObject({ status: 'sent', sentDate: '2026-11-02', paidDate: null });
    const paid = biz.invoices.setStatus(inv.id, 'paid', { date: '2026-11-20' });
    expect(paid).toMatchObject({ status: 'paid', sentDate: '2026-11-02', paidDate: '2026-11-20' });
    expect(() => biz.invoices.save({ ...paid, notes: 'edit' }, { company })).toThrow(/is paid/);
    expect(biz.invoices.setStatus(inv.id, 'sent')).toMatchObject({ status: 'sent', sentDate: '2026-11-02', paidDate: null });
    expect(biz.invoices.setStatus(inv.id, 'draft')).toMatchObject({ status: 'draft', sentDate: null });
    expect(() => biz.invoices.setStatus(inv.id, 'void')).toThrow(/Status/);

    const copy = biz.invoices.duplicate(inv.id, { company, on: '2026-12-01' });
    expect(copy).toMatchObject({ number: 'INV-0002', status: 'draft', issueDate: '2026-12-01', dueDate: '2026-12-15', total: inv.total });
  });
});

describe('overview', () => {
  it('aggregates counts, money per currency and what is due soon', () => {
    const { biz } = setup();
    const empty = biz.overview('2026-11-27');
    expect(empty.isNew).toBe(true);
    expect(empty.outstanding).toEqual([]);

    const ada = biz.clients.save({ name: 'Ada', status: 'active', followUp: '2026-11-30' });
    biz.clients.save({ name: 'Lead', status: 'lead', followUp: '2027-01-30' });
    const p = biz.projects.save({ name: 'Site', status: 'active', deadline: '2026-11-25', clientId: ada.id });
    biz.projects.save({ name: 'Done', status: 'done', deadline: '2026-11-20' });
    biz.tasks.save({ title: 'Late', dueDate: '2026-11-26', projectId: p.id });
    biz.tasks.save({ title: 'Today', dueDate: '2026-11-27' });
    biz.tasks.save({ title: 'Far', dueDate: '2026-12-25' });
    biz.tasks.save({ title: 'Finished', dueDate: '2026-11-27', done: true });

    const a = biz.invoices.save(invoiceInput(ada.id, { dueDate: '2026-11-20' }), { company }); // $100 overdue
    biz.invoices.setStatus(a.id, 'sent', { date: '2026-11-01' });
    const b = biz.invoices.save(invoiceInput(ada.id, { currency: 'EUR', items: [item({ unitPrice: 5050 })], dueDate: '2026-12-01' }), { company });
    biz.invoices.setStatus(b.id, 'sent', { date: '2026-11-01' });
    const d = biz.invoices.save(invoiceInput(ada.id, { items: [item({ unitPrice: 2500 })] }), { company });
    biz.invoices.setStatus(d.id, 'paid', { date: '2026-11-10' });
    biz.invoices.save(invoiceInput(ada.id), { company }); // draft

    const o = biz.overview('2026-11-27');
    expect(o.isNew).toBe(false);
    expect(o.counts).toEqual({
      clients: 2,
      activeClients: 1,
      leads: 1,
      projects: 2,
      activeProjects: 1,
      openTasks: 3,
      overdueTasks: 1,
      invoices: 4,
      draftInvoices: 1,
      overdueInvoices: 1,
    });
    expect(o.outstanding).toEqual([
      { currency: 'USD', amount: 10000, count: 1 },
      { currency: 'EUR', amount: 5050, count: 1 },
    ]);
    expect(o.overdue).toEqual([{ currency: 'USD', amount: 10000, count: 1 }]);
    expect(o.paidThisMonth).toEqual([{ currency: 'USD', amount: 2500, count: 1 }]);
    expect(o.dueSoon.map((x) => [x.kind, x.title, x.overdue])).toEqual([
      ['invoice', 'INV-0001 payment due', true],
      ['deadline', 'Site', true],
      ['task', 'Late', true],
      ['task', 'Today', false],
      ['followup', 'Follow up with Ada', false],
      ['invoice', 'INV-0002 payment due', false],
    ]);
    expect(o.recentInvoices).toHaveLength(4);
  });
});
