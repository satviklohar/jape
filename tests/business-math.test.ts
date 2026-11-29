import { describe, expect, it } from 'vitest';
import { addDays, daysBetween, formatDay, isDay, relativeDay } from '../src/business/dates';
import { allocate, computeTotals, displayStatus, formatInvoiceNumber, lineAmount } from '../src/business/invoice-math';
import { formatMoney, minorToInput, parseMoney, roundDiv } from '../src/business/money';
import { esc, pdfFileName, renderInvoiceHtml } from '../src/business/invoice-html';
import { DEFAULT_COMPANY } from '../src/business/company-store';
import type { Invoice } from '../src/business/types';

describe('business dates', () => {
  it('validates real calendar days', () => {
    expect(isDay('2026-11-27')).toBe(true);
    expect(isDay('2028-02-29')).toBe(true);
    expect(isDay('2026-02-29')).toBe(false);
    expect(isDay('2026-13-01')).toBe(false);
    expect(isDay('2026-1-01')).toBe(false);
    expect(isDay(20261127)).toBe(false);
  });

  it('adds days across months, years and DST', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2026-03-28', 7)).toBe('2026-04-04');
    expect(daysBetween('2026-11-27', '2026-12-11')).toBe(14);
  });

  it('formats days for people', () => {
    expect(formatDay('2026-11-27')).toBe('27 Nov 2026');
    expect(formatDay(null)).toBe('');
    expect(relativeDay('2026-11-27', '2026-11-27')).toBe('Today');
    expect(relativeDay('2026-11-28', '2026-11-27')).toBe('Tomorrow');
    expect(relativeDay('2026-11-24', '2026-11-27')).toBe('3 days ago');
    expect(relativeDay('2027-02-01', '2026-11-27')).toBe('1 Feb 2027');
  });
});

describe('money', () => {
  it('parses typed amounts into minor units without floats', () => {
    expect(parseMoney('1,234.5', 'USD')).toBe(123450);
    expect(parseMoney('$0.10', 'USD')).toBe(10);
    expect(parseMoney('19.99', 'EUR')).toBe(1999);
    expect(parseMoney('12', 'JPY')).toBe(12);
    expect(parseMoney('12.5', 'JPY')).toBeNull();
    expect(parseMoney('1.234', 'USD')).toBeNull();
    expect(parseMoney('-5', 'USD')).toBeNull();
    expect(parseMoney('abc', 'USD')).toBeNull();
    expect(parseMoney('', 'USD')).toBeNull();
    expect(parseMoney('.', 'USD')).toBeNull();
    expect(parseMoney('.5', 'USD')).toBe(50);
    expect(parseMoney('12,50', 'EUR')).toBe(1250); // decimal comma
    expect(parseMoney('1,500', 'USD')).toBe(150000); // thousands separator
    expect(parseMoney('1,234,567.89', 'USD')).toBe(123456789);
    expect(parseMoney('€ 1 250,5', 'EUR')).toBe(125050);
  });

  it('formats minor units', () => {
    expect(minorToInput(123450, 'USD')).toBe('1234.50');
    expect(minorToInput(5, 'USD')).toBe('0.05');
    expect(minorToInput(500, 'JPY')).toBe('500');
    expect(formatMoney(123450, 'USD')).toBe('$1,234.50');
    expect(formatMoney(99, 'GBP')).toBe('£0.99');
    expect(formatMoney(100000, 'INR')).toBe('₹1,000.00');
  });

  it('rounds half away from zero', () => {
    expect(roundDiv(5n, 10n)).toBe(1n);
    expect(roundDiv(4n, 10n)).toBe(0n);
    expect(roundDiv(-5n, 10n)).toBe(-1n);
    expect(roundDiv(15n, 10n)).toBe(2n);
  });
});

describe('invoice totals', () => {
  it('multiplies fractional quantities exactly and rounds per line', () => {
    expect(lineAmount({ quantity: 1.5, unitPrice: 3333 })).toBe(5000); // 4999.5 → 5000
    expect(lineAmount({ quantity: 0.333, unitPrice: 100 })).toBe(33);
    expect(lineAmount({ quantity: 3, unitPrice: 1999 })).toBe(5997);
    // 0.1 + 0.2 style float traps don't apply: 0.1 h × $0.30 = 3 cents
    expect(lineAmount({ quantity: 0.1, unitPrice: 30 })).toBe(3);
  });

  it('computes subtotal, per-rate tax and total', () => {
    const t = computeTotals(
      [
        { quantity: 10, unitPrice: 12500, taxRate: 20 }, // 1250.00, tax 250.00
        { quantity: 1, unitPrice: 999, taxRate: 7.5 }, // 9.99, tax 0.749 → 0.75
        { quantity: 2, unitPrice: 500, taxRate: 0 },
      ],
      'none',
      0,
    );
    expect(t.lines).toEqual([125000, 999, 1000]);
    expect(t.subtotal).toBe(126999);
    expect(t.taxes).toEqual([
      { rate: 7.5, base: 999, tax: 75 },
      { rate: 20, base: 125000, tax: 25000 },
    ]);
    expect(t.tax).toBe(25075);
    expect(t.total).toBe(126999 + 25075);
  });

  it('applies a percent discount before tax', () => {
    const t = computeTotals([{ quantity: 1, unitPrice: 10000, taxRate: 10 }], 'percent', 15);
    expect(t.discount).toBe(1500);
    expect(t.tax).toBe(850); // 10% of 85.00
    expect(t.total).toBe(10000 - 1500 + 850);
  });

  it('spreads a fixed discount across lines so the shares add up', () => {
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocate(0, [5, 5])).toEqual([0, 0]);
    const t = computeTotals(
      [
        { quantity: 1, unitPrice: 3000, taxRate: 20 },
        { quantity: 1, unitPrice: 1000, taxRate: 0 },
      ],
      'amount',
      1000,
    );
    // 750 of the discount comes off the taxed line, 250 off the untaxed one.
    expect(t.discount).toBe(1000);
    expect(t.taxes).toEqual([{ rate: 20, base: 2250, tax: 450 }]);
    expect(t.total).toBe(4000 - 1000 + 450);
  });

  it('never discounts more than the subtotal', () => {
    const t = computeTotals([{ quantity: 1, unitPrice: 500, taxRate: 10 }], 'amount', 900);
    expect(t.discount).toBe(500);
    expect(t.total).toBe(0);
    expect(computeTotals([], 'percent', 50).total).toBe(0);
  });

  it('computes overdue only for sent invoices past their due date', () => {
    expect(displayStatus({ status: 'sent', dueDate: '2026-11-26' }, '2026-11-27')).toBe('overdue');
    expect(displayStatus({ status: 'sent', dueDate: '2026-11-27' }, '2026-11-27')).toBe('sent');
    expect(displayStatus({ status: 'draft', dueDate: '2026-01-01' }, '2026-11-27')).toBe('draft');
    expect(displayStatus({ status: 'paid', dueDate: '2026-01-01' }, '2026-11-27')).toBe('paid');
  });

  it('formats invoice numbers', () => {
    expect(formatInvoiceNumber('INV-', 1)).toBe('INV-0001');
    expect(formatInvoiceNumber('2026/', 12345)).toBe('2026/12345');
    expect(pdfFileName('INV-0001')).toBe('INV-0001.pdf');
    expect(pdfFileName('2026/../07')).toBe('2026-..-07.pdf');
  });
});

describe('invoice HTML', () => {
  const invoice: Invoice = {
    id: 1,
    number: 'INV-0001',
    clientId: 1,
    projectId: null,
    issueDate: '2026-11-27',
    dueDate: '2026-12-11',
    currency: 'USD',
    items: [{ description: '<script>alert(1)</script>\nDesign work', quantity: 2, unitPrice: 5000, taxRate: 10 }],
    discountType: 'none',
    discountValue: 0,
    notes: 'Thanks <b>a lot</b>',
    terms: 'Net 14 & "late fees" apply',
    status: 'sent',
    sentDate: '2026-11-27',
    paidDate: null,
    subtotal: 10000,
    discount: 0,
    tax: 1000,
    total: 11000,
    createdAt: 1,
    updatedAt: 1,
  };
  const html = renderInvoiceHtml({
    invoice,
    client: { name: 'Acme <img src=x onerror=alert(1)>', company: "O'Brien & Co", email: 'a@b.co', phone: '' },
    project: { name: '</title><script>x()</script>' },
    company: { ...DEFAULT_COMPANY, name: 'Studio "Jape"', address: 'Line 1\nLine <2>' },
  });

  it('escapes every user-provided string', () => {
    expect(esc(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<img/i);
    expect(html).not.toContain('<b>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;<br>Design work');
    expect(html).toContain('O&#39;Brien &amp; Co');
    expect(html).toContain('Studio &quot;Jape&quot;');
    expect(html).toContain('Line 1<br>Line &lt;2&gt;');
  });

  it('includes the invoice details and totals, with a script-blocking CSP', () => {
    expect(html).toContain("default-src 'none'");
    expect(html).toContain('<title>INV-0001</title>');
    expect(html).toContain('11 Dec 2026');
    expect(html).toContain('$100.00'); // subtotal
    expect(html).toContain('$10.00'); // tax
    expect(html).toContain('$110.00'); // total
    expect(html).toContain('Net 14 &amp; &quot;late fees&quot; apply');
  });

  it('shows a paid invoice with nothing due', () => {
    const paid = renderInvoiceHtml({ invoice: { ...invoice, status: 'paid', paidDate: '2026-12-01' }, client: { name: 'A', company: '', email: '', phone: '' }, project: null, company: DEFAULT_COMPANY });
    expect(paid).toContain('PAID');
    expect(paid).toContain('$0.00');
  });
});
