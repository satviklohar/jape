import { describe, expect, it } from 'vitest';
import { createBusiness } from '../src/business/business';
import { DEFAULT_COMPANY } from '../src/business/company-store';
import { computeTotals } from '../src/business/invoice-math';
import { DEFAULT_SECTIONS, isOpenProposal, proposalStatus } from '../src/business/proposal-math';
import { renderProposalHtml } from '../src/business/proposal-html';
import { PROPOSAL_SEQ_KEY } from '../src/business/proposals-store';
import type { Company, Proposal } from '../src/business/types';
import { memoryDb } from './helpers';

const company: Company = { ...DEFAULT_COMPANY, name: 'Studio', proposalPrefix: 'QUO-', defaultDueDays: 30, paymentTerms: 'Pay within 30 days.' };
const item = (over: Record<string, unknown> = {}) => ({ description: 'Design', quantity: 1, unitPrice: 100000, taxRate: 0, ...over });
const input = (clientId: number, over: Record<string, unknown> = {}) => ({
  clientId,
  title: 'Website redesign',
  issueDate: '2026-11-27',
  validUntil: '2026-12-27',
  currency: 'USD',
  sections: [...DEFAULT_SECTIONS],
  items: [item()],
  ...over,
});

function setup() {
  const { db, kv } = memoryDb();
  const biz = createBusiness(db);
  biz.company.set(company);
  const ada = biz.clients.save({ name: 'Ada' });
  const site = biz.projects.save({ name: 'Site', clientId: ada.id });
  const save = (over: Record<string, unknown> = {}) => biz.proposals.save(input(ada.id, over), { company });
  return { biz, kv, ada, site, save };
}

describe('proposal status', () => {
  it('computes expiry from the valid-until date', () => {
    const p = (status: Proposal['status'], validUntil = '2026-11-26') => ({ status, validUntil });
    expect(proposalStatus(p('draft'), '2026-11-27')).toBe('expired');
    expect(proposalStatus(p('sent'), '2026-11-27')).toBe('expired');
    expect(proposalStatus(p('sent', '2026-11-27'), '2026-11-27')).toBe('sent'); // valid through the whole last day
    expect(proposalStatus(p('accepted'), '2026-11-27')).toBe('accepted');
    expect(proposalStatus(p('declined'), '2026-11-27')).toBe('declined');
    expect(isOpenProposal(p('sent', '2026-11-27'), '2026-11-27')).toBe(true);
    expect(isOpenProposal(p('sent'), '2026-11-27')).toBe(false);
    expect(isOpenProposal(p('accepted', '2027-01-01'), '2026-11-27')).toBe(false);
  });
});

describe('proposals', () => {
  it('numbers proposals with their own prefix and never reuses a number', () => {
    const { biz, kv, ada, save } = setup();
    expect(biz.proposals.nextNumber(company)).toEqual({ number: 'QUO-0001', seq: 1 });
    const a = save();
    const b = save();
    expect([a.number, b.number]).toEqual(['QUO-0001', 'QUO-0002']);
    biz.proposals.remove(b.id);
    expect(kv.get(PROPOSAL_SEQ_KEY, 0)).toBe(2);
    expect(save().number).toBe('QUO-0003');
    expect(biz.proposals.save(input(ada.id), { company: { proposalPrefix: 'Q2026-' } }).number).toBe('Q2026-0004');
    // Invoice numbering is separate.
    expect(biz.invoices.nextNumber(company).number).toBe('INV-0001');
  });

  it('stores sections, items and totals in minor units', () => {
    const { save, site } = setup();
    const items = [item({ quantity: 2.5, unitPrice: 4000, taxRate: 20 }), item({ description: 'Hosting', unitPrice: 1999 })];
    const p = save({ projectId: site.id, items, discountType: 'percent', discountValue: 12.5, sections: [{ heading: 'Scope', body: '  Pages:\n- Home\n- About  ' }] });
    const t = computeTotals(items, 'percent', 12.5);
    expect(p).toMatchObject({ status: 'draft', subtotal: t.subtotal, discount: t.discount, tax: t.tax, total: t.total, projectName: 'Site', clientName: 'Ada', discountValue: 12.5, invoiceId: null });
    expect(p.total).toBe(11999 - 1500 + 1750);
    expect(p.sections).toEqual([{ heading: 'Scope', body: 'Pages:\n- Home\n- About' }]);
    expect(p.items[0]).toEqual({ description: 'Design', quantity: 2.5, unitPrice: 4000, taxRate: 20 });
  });

  it('validates every field', () => {
    const { save } = setup();
    expect(() => save({ title: ' ' })).toThrow(/Title is required/);
    expect(() => save({ clientId: 999 })).toThrow(/client no longer exists/);
    expect(() => save({ projectId: 999 })).toThrow(/project no longer exists/);
    expect(() => save({ validUntil: '2026-11-01' })).toThrow(/before the issue date/);
    expect(() => save({ validUntil: '' })).toThrow(/Valid until is required/);
    expect(() => save({ currency: 'XYZ' })).toThrow(/currency/);
    expect(() => save({ items: [] })).toThrow(/at least one line/);
    expect(() => save({ items: Array.from({ length: 101 }, () => item()) })).toThrow(/A proposal can have at most 100/);
    expect(() => save({ items: [item({ unitPrice: -1 })] })).toThrow(/unit price/);
    expect(() => save({ sections: [{ heading: '', body: 'x' }] })).toThrow(/Section 1 heading is required/);
    expect(() => save({ sections: [{ heading: 'x'.repeat(121), body: '' }] })).toThrow(/too long/);
    expect(() => save({ sections: Array.from({ length: 21 }, () => ({ heading: 'A', body: '' })) })).toThrow(/at most 20 sections/);
    expect(() => save({ sections: 'nope' })).toThrow(/list/);
    expect(() => save({ discountType: 'percent', discountValue: 101 })).toThrow(/Discount/);
  });

  it('moves through draft → sent → accepted/declined, locks answered proposals and duplicates', () => {
    const { biz, save } = setup();
    const p = save();
    expect(biz.proposals.setStatus(p.id, 'sent', { date: '2026-11-28' })).toMatchObject({ status: 'sent', sentDate: '2026-11-28', decidedDate: null });
    const accepted = biz.proposals.setStatus(p.id, 'accepted', { date: '2026-12-01' });
    expect(accepted).toMatchObject({ status: 'accepted', sentDate: '2026-11-28', decidedDate: '2026-12-01' });
    expect(() => biz.proposals.save({ ...accepted, title: 'Changed' }, { company })).toThrow(/has been accepted/);
    expect(biz.proposals.setStatus(p.id, 'declined', { date: '2026-12-02' })).toMatchObject({ status: 'declined', decidedDate: '2026-12-02' });
    expect(biz.proposals.setStatus(p.id, 'sent')).toMatchObject({ status: 'sent', decidedDate: null, sentDate: '2026-11-28' });
    expect(biz.proposals.setStatus(p.id, 'draft')).toMatchObject({ status: 'draft', sentDate: null });
    expect(() => biz.proposals.setStatus(p.id, 'expired')).toThrow(/Status/);
    // Accepting straight from a draft counts as sent on the same day.
    expect(biz.proposals.setStatus(p.id, 'accepted', { date: '2026-12-03' })).toMatchObject({ sentDate: '2026-12-03', decidedDate: '2026-12-03' });

    const copy = biz.proposals.duplicate(p.id, { company, on: '2027-01-10' });
    expect(copy).toMatchObject({ number: 'QUO-0002', status: 'draft', issueDate: '2027-01-10', validUntil: '2027-02-09', total: p.total, sentDate: null, invoiceId: null });
    expect(copy.sections).toEqual(p.sections);
  });

  it('converts an accepted proposal into a linked draft invoice', () => {
    const { biz, ada, site, save } = setup();
    const p = save({ projectId: site.id, currency: 'EUR', items: [item({ taxRate: 10 }), item({ description: 'Extra', quantity: 3, unitPrice: 2500 })], discountType: 'amount', discountValue: 5000 });
    expect(() => biz.proposalToInvoice(p.id)).toThrow(/Only an accepted proposal/);
    biz.proposals.setStatus(p.id, 'accepted', { date: '2026-11-30' });

    const inv = biz.proposalToInvoice(p.id, { on: '2026-12-01' });
    expect(inv).toMatchObject({
      status: 'draft',
      clientId: ada.id,
      projectId: site.id,
      currency: 'EUR',
      issueDate: '2026-12-01',
      dueDate: '2026-12-31',
      discountType: 'amount',
      discountValue: 5000,
      subtotal: p.subtotal,
      tax: p.tax,
      total: p.total,
      terms: 'Pay within 30 days.',
      notes: 'Based on proposal QUO-0001: Website redesign',
      proposalId: p.id,
      proposalNumber: 'QUO-0001',
    });
    expect(inv.items).toEqual(p.items);
    expect(biz.proposals.get(p.id)).toMatchObject({ invoiceId: inv.id, invoiceNumber: inv.number });
    expect(biz.proposals.forInvoice(inv.id)?.id).toBe(p.id);

    expect(() => biz.proposalToInvoice(p.id)).toThrow(/already been turned into INV-0001/);
    expect(() => biz.proposals.setStatus(p.id, 'sent')).toThrow(/Delete that invoice first/);

    // Deleting the invoice frees the proposal to be converted again.
    biz.invoices.remove(inv.id);
    expect(biz.proposals.get(p.id)?.invoiceId).toBeNull();
    expect(biz.proposalToInvoice(p.id).number).toBe('INV-0002');
    // Deleting the proposal keeps the invoice, just without the link.
    biz.proposals.remove(p.id);
    expect(biz.invoices.list()[0]).toMatchObject({ number: 'INV-0002', proposalId: null });
  });

  it('keeps clients with proposals, and unlinks proposals from deleted projects', () => {
    const { biz, ada, site, save } = setup();
    const p = save({ projectId: site.id });
    expect(() => biz.clients.remove(ada.id)).toThrow(/has 1 proposal/);
    expect(biz.projects.impact(site.id)).toMatchObject({ proposals: 1 });
    biz.projects.remove(site.id);
    expect(biz.proposals.get(p.id)?.projectId).toBeNull();
    biz.proposals.remove(p.id);
    expect(biz.clients.remove(ada.id)).toEqual({ unlinkedProjects: 0 });
    expect(biz.clientDetail).toBeTypeOf('function');
  });

  it('shows up in the overview and in client and project details', () => {
    const { biz, ada, site, save } = setup();
    const sent = save({ validUntil: '2026-12-02', projectId: site.id }); // sent, expiring in 5 days
    biz.proposals.setStatus(sent.id, 'sent', { date: '2026-11-27' });
    const sentEur = save({ currency: 'EUR', items: [item({ unitPrice: 5000 })], validUntil: '2027-01-30' });
    biz.proposals.setStatus(sentEur.id, 'sent', { date: '2026-11-27' });
    save({ validUntil: '2026-11-28' }); // draft, expiring tomorrow
    const old = save({ issueDate: '2026-10-01', validUntil: '2026-11-01' }); // expired
    biz.proposals.setStatus(old.id, 'sent', { date: '2026-10-01' });
    const won = save();
    biz.proposals.setStatus(won.id, 'accepted', { date: '2026-11-27' });

    const o = biz.overview('2026-11-27');
    expect(o.proposals).toEqual({
      open: [
        { currency: 'USD', amount: 100000, count: 1 },
        { currency: 'EUR', amount: 5000, count: 1 },
      ],
      openCount: 2,
      expiringSoon: 2,
      drafts: 1,
      acceptedNotInvoiced: 1,
    });
    expect(o.dueSoon.filter((d) => d.kind === 'proposal').map((d) => [d.title, d.date, d.overdue])).toEqual([
      ['QUO-0003 valid until', '2026-11-28', false],
      ['QUO-0001 valid until', '2026-12-02', false],
    ]);
    expect(biz.clientDetail(ada.id).proposals).toHaveLength(5);
    expect(biz.projectDetail(site.id).proposals.map((p) => p.id)).toEqual([sent.id]);
  });
});

describe('proposal PDF page', () => {
  const proposal = (over: Partial<Proposal> = {}): Proposal => ({
    id: 1,
    number: 'QUO-0001',
    clientId: 1,
    projectId: null,
    title: 'Website <script>alert(1)</script>',
    issueDate: '2026-11-27',
    validUntil: '2026-12-27',
    currency: 'USD',
    sections: [
      { heading: 'Scope & "goals"', body: 'First <b>para</b>\nsame para\n\nSecond <img src=x onerror=alert(1)>' },
      { heading: 'Empty', body: '   ' },
    ],
    items: [{ description: '<iframe src="https://evil">', quantity: 2, unitPrice: 12345, taxRate: 10 }],
    discountType: 'none',
    discountValue: 0,
    status: 'sent',
    sentDate: null,
    decidedDate: null,
    invoiceId: null,
    subtotal: 0,
    discount: 0,
    tax: 0,
    total: 0,
    createdAt: 0,
    updatedAt: 0,
    ...over,
  });

  it('escapes every user string and keeps the page script-free', () => {
    const html = renderProposalHtml({
      proposal: proposal(),
      client: { name: '<b>Ada</b>', company: 'Acme & "Co"', email: 'a@x.io', phone: "'+1'" },
      project: { name: '</title><script>x</script>' },
      company: { ...company, name: 'Studio <svg onload=alert(1)>', address: 'Line 1\n<Line 2>', email: 'me@studio.dev' },
    });
    expect(html).toContain(`content="default-src 'none'; style-src 'unsafe-inline'"`);
    expect(html).not.toMatch(/<script|<img|<iframe|<svg|<b>/i);
    expect(html).toContain('Website &lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&lt;b&gt;Ada&lt;/b&gt;');
    expect(html).toContain('Acme &amp; &quot;Co&quot;');
    expect(html).toContain('&#39;+1&#39;');
    expect(html).toContain('&lt;/title&gt;&lt;script&gt;x&lt;/script&gt;');
    expect(html).toContain('<h2>Scope &amp; &quot;goals&quot;</h2><p>First &lt;b&gt;para&lt;/b&gt;<br>same para</p><p>Second &lt;img src=x onerror=alert(1)&gt;</p>');
    expect(html).not.toContain('<h2>Empty</h2>'); // sections without text are left out
    expect(html).toContain('&lt;iframe src=&quot;https://evil&quot;&gt;');
    expect(html).toContain('Line 1<br>&lt;Line 2&gt;');
    // Pricing, validity and the signature block.
    expect(html).toContain('$246.90'); // 2 × 123.45
    expect(html).toContain('$271.59'); // + 10% tax
    expect(html).toContain('valid until <strong>27 Dec 2026</strong>');
    expect(html).toContain('Signature — &lt;b&gt;Ada&lt;/b&gt;, Acme &amp; &quot;Co&quot;');
    expect(html).toContain('Signature — Studio &lt;svg onload=alert(1)&gt;');
    expect(html).toContain('return a copy to Studio &lt;svg onload=alert(1)&gt; at me@studio.dev');
  });

  it('shows a discount line and works without business details', () => {
    const html = renderProposalHtml({ proposal: proposal({ discountType: 'percent', discountValue: 10 }), client: { name: 'Ada', company: '', email: '', phone: '' }, project: null, company: DEFAULT_COMPANY });
    expect(html).toContain('Discount (10%)');
    expect(html).toContain('Signature — Service provider');
    expect(html).toContain('return a copy to us.');
    expect(html).not.toContain('<footer>');
  });
});
