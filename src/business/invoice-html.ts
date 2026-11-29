// Builds the printable invoice page that invoice-pdf.ts turns into a PDF. Pure: every value that
// came from the user goes through esc(), and the page has a CSP that forbids scripts and any
// network access (it's also rendered with JavaScript disabled).

import { formatDay } from './dates';
import { computeTotals } from './invoice-math';
import { formatMoney } from './money';
import type { Client, Company, Invoice, Project } from './types';

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Escapes text for HTML content and attribute values. */
export const esc = (value: unknown): string => String(value ?? '').replace(/[&<>"']/g, (ch) => ENTITIES[ch]);

/** Escaped, with line breaks kept. */
const multiline = (value: string) => esc(value).replace(/\n/g, '<br>');

const trimNumber = (n: number) => String(Number(n.toFixed(3)));

const lines = (values: (string | false | null | undefined)[]) =>
  values
    .filter(Boolean)
    .map((v) => `<div>${v}</div>`)
    .join('');

export interface InvoiceDocument {
  invoice: Invoice;
  client: Pick<Client, 'name' | 'company' | 'email' | 'phone'>;
  project: Pick<Project, 'name'> | null;
  company: Company;
}

export function renderInvoiceHtml({ invoice, client, project, company }: InvoiceDocument): string {
  const money = (minor: number) => esc(formatMoney(minor, invoice.currency));
  const totals = computeTotals(invoice.items, invoice.discountType, invoice.discountValue);
  const paid = invoice.status === 'paid';
  const amountDue = paid ? 0 : totals.total;

  const from = lines([
    company.address && multiline(company.address),
    company.email && esc(company.email),
    company.phone && esc(company.phone),
    company.website && esc(company.website.replace(/^https?:\/\//, '').replace(/\/$/, '')),
    company.taxId && `Tax ID: ${esc(company.taxId)}`,
  ]);
  const billTo = lines([
    `<strong>${esc(client.name)}</strong>`,
    client.company && client.company !== client.name && esc(client.company),
    client.email && esc(client.email),
    client.phone && esc(client.phone),
  ]);

  const items = invoice.items
    .map(
      (it, i) => `<tr>
        <td class="desc">${multiline(it.description)}</td>
        <td class="num">${esc(trimNumber(it.quantity))}</td>
        <td class="num">${money(it.unitPrice)}</td>
        <td class="num">${it.taxRate ? `${esc(trimNumber(it.taxRate))}%` : '—'}</td>
        <td class="num">${money(totals.lines[i])}</td>
      </tr>`,
    )
    .join('');

  const discountLabel = invoice.discountType === 'percent' ? `Discount (${esc(trimNumber(invoice.discountValue))}%)` : 'Discount';
  const summary = [
    `<tr><td>Subtotal</td><td class="num">${money(totals.subtotal)}</td></tr>`,
    totals.discount > 0 && `<tr><td>${discountLabel}</td><td class="num">−${money(totals.discount)}</td></tr>`,
    ...totals.taxes.map((t) => `<tr><td>Tax ${esc(trimNumber(t.rate))}% <span class="muted">on ${money(t.base)}</span></td><td class="num">${money(t.tax)}</td></tr>`),
    `<tr class="total"><td>Total</td><td class="num">${money(totals.total)}</td></tr>`,
    paid && `<tr><td>Paid${invoice.paidDate ? ` ${esc(formatDay(invoice.paidDate))}` : ''}</td><td class="num">−${money(totals.total)}</td></tr>`,
    `<tr class="due"><td>Amount due (${esc(invoice.currency)})</td><td class="num">${money(amountDue)}</td></tr>`,
  ]
    .filter(Boolean)
    .join('');

  const terms = invoice.terms;
  const footer = [company.name, company.taxId && `Tax ID ${company.taxId}`, company.email].filter(Boolean).map(esc).join(' · ');

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${esc(invoice.number)}</title>
<style>
  @page { size: A4; margin: 16mm 15mm 18mm; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body { font: 10pt/1.45 -apple-system, "Helvetica Neue", Helvetica, Arial, sans-serif; color: #1f2430; }
  .muted { color: #6b7280; }
  .label { margin-bottom: 4px; color: #6b7280; font-size: 7.5pt; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; }
  header { display: flex; justify-content: space-between; gap: 24px; padding-bottom: 18px; border-bottom: 2px solid #1f2430; }
  .biz { font-size: 16pt; font-weight: 700; letter-spacing: -0.2px; margin-bottom: 4px; }
  .from { color: #4b5263; max-width: 60%; }
  .doc { text-align: right; }
  .doc h1 { margin: 0 0 8px; font-size: 22pt; letter-spacing: 0.12em; font-weight: 300; }
  .meta td { padding: 1px 0 1px 14px; }
  .meta td:first-child { color: #6b7280; }
  .meta td:last-child { font-weight: 600; }
  .parties { display: flex; gap: 24px; margin: 22px 0; }
  .parties > div { flex: 1; }
  .amount { text-align: right; padding: 12px 14px; border-radius: 6px; background: #f3f4f6; }
  .amount .big { font-size: 17pt; font-weight: 700; }
  .stamp { display: inline-block; margin-top: 4px; padding: 1px 8px; border: 1.5px solid #15803d; border-radius: 4px; color: #15803d; font-weight: 700; font-size: 8pt; letter-spacing: 0.1em; }
  table { border-collapse: collapse; }
  .items { width: 100%; margin-top: 6px; }
  .items th { padding: 7px 8px; background: #f3f4f6; color: #4b5263; font-size: 7.5pt; font-weight: 700; letter-spacing: 0.06em; text-align: left; text-transform: uppercase; }
  .items td { padding: 9px 8px; border-bottom: 1px solid #e5e7eb; vertical-align: top; }
  .items tr { page-break-inside: avoid; }
  .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .items th.num { text-align: right; }
  .desc { width: 52%; }
  .summary { display: flex; justify-content: flex-end; margin-top: 14px; page-break-inside: avoid; }
  .summary table { min-width: 46%; }
  .summary td { padding: 5px 8px; }
  .summary .total td { border-top: 1px solid #d1d5db; font-weight: 700; }
  .summary .due td { background: #1f2430; color: #fff; font-weight: 700; font-size: 11pt; }
  .notes { display: flex; gap: 24px; margin-top: 28px; page-break-inside: avoid; }
  .notes > div { flex: 1; color: #4b5263; }
  footer { margin-top: 36px; padding-top: 10px; border-top: 1px solid #e5e7eb; color: #9ca3af; font-size: 8pt; text-align: center; }
</style></head>
<body>
  <header>
    <div class="from">
      ${company.name ? `<div class="biz">${esc(company.name)}</div>` : ''}
      ${from}
    </div>
    <div class="doc">
      <h1>INVOICE</h1>
      <table class="meta">
        <tr><td>Invoice no.</td><td>${esc(invoice.number)}</td></tr>
        <tr><td>Issue date</td><td>${esc(formatDay(invoice.issueDate))}</td></tr>
        <tr><td>Due date</td><td>${esc(formatDay(invoice.dueDate))}</td></tr>
      </table>
    </div>
  </header>
  <section class="parties">
    <div><div class="label">Bill to</div>${billTo}</div>
    ${project ? `<div><div class="label">Project</div><div>${esc(project.name)}</div></div>` : ''}
    <div class="amount">
      <div class="label">${paid ? 'Amount due' : `Due ${esc(formatDay(invoice.dueDate))}`}</div>
      <div class="big">${money(amountDue)}</div>
      ${paid ? '<div class="stamp">PAID</div>' : ''}
    </div>
  </section>
  <table class="items">
    <thead><tr><th>Description</th><th class="num">Qty</th><th class="num">Unit price</th><th class="num">Tax</th><th class="num">Amount</th></tr></thead>
    <tbody>${items}</tbody>
  </table>
  <div class="summary"><table>${summary}</table></div>
  ${
    invoice.notes || terms
      ? `<section class="notes">
    ${invoice.notes ? `<div><div class="label">Notes</div>${multiline(invoice.notes)}</div>` : ''}
    ${terms ? `<div><div class="label">Payment terms</div>${multiline(terms)}</div>` : ''}
  </section>`
      : ''
  }
  ${footer ? `<footer>${footer}</footer>` : ''}
</body></html>`;
}

/** A safe file name for the PDF: 'INV-0001.pdf'. */
export const pdfFileName = (number: string): string => `${number.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+/, '') || 'invoice'}.pdf`;
