// Builds the printable proposal (quote) page that invoice-pdf.ts turns into a PDF. Pure: every value
// that came from the user goes through esc(), and the page has a CSP that forbids scripts and any
// network access (it's also rendered with JavaScript disabled), exactly like invoices.

import { formatDay } from './dates';
import { esc } from './invoice-html';
import { computeTotals } from './invoice-math';
import { formatMoney } from './money';
import type { Client, Company, Project, Proposal } from './types';

const multiline = (value: string) => esc(value).replace(/\n/g, '<br>');
const trimNumber = (n: number) => String(Number(n.toFixed(3)));
const lines = (values: (string | false | null | undefined)[]) =>
  values
    .filter(Boolean)
    .map((v) => `<div>${v}</div>`)
    .join('');

/** Paragraphs from a plain-text block: blank lines split paragraphs, single newlines stay as breaks. */
const paragraphs = (body: string) =>
  body
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${multiline(p)}</p>`)
    .join('');

export interface ProposalDocument {
  proposal: Proposal;
  client: Pick<Client, 'name' | 'company' | 'email' | 'phone'>;
  project: Pick<Project, 'name'> | null;
  company: Company;
}

export function renderProposalHtml({ proposal, client, project, company }: ProposalDocument): string {
  const money = (minor: number) => esc(formatMoney(minor, proposal.currency));
  const totals = computeTotals(proposal.items, proposal.discountType, proposal.discountValue);

  const from = lines([
    company.address && multiline(company.address),
    company.email && esc(company.email),
    company.phone && esc(company.phone),
    company.website && esc(company.website.replace(/^https?:\/\//, '').replace(/\/$/, '')),
    company.taxId && `Tax ID: ${esc(company.taxId)}`,
  ]);
  const preparedFor = lines([
    `<strong>${esc(client.name)}</strong>`,
    client.company && client.company !== client.name && esc(client.company),
    client.email && esc(client.email),
    client.phone && esc(client.phone),
  ]);

  const sections = proposal.sections
    .filter((s) => s.body.trim())
    .map((s) => `<section class="block"><h2>${esc(s.heading)}</h2>${paragraphs(s.body)}</section>`)
    .join('');

  const items = proposal.items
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

  const discountLabel = proposal.discountType === 'percent' ? `Discount (${esc(trimNumber(proposal.discountValue))}%)` : 'Discount';
  const summary = [
    `<tr><td>Subtotal</td><td class="num">${money(totals.subtotal)}</td></tr>`,
    totals.discount > 0 && `<tr><td>${discountLabel}</td><td class="num">−${money(totals.discount)}</td></tr>`,
    ...totals.taxes.map((t) => `<tr><td>Tax ${esc(trimNumber(t.rate))}% <span class="muted">on ${money(t.base)}</span></td><td class="num">${money(t.tax)}</td></tr>`),
    `<tr class="due"><td>Total (${esc(proposal.currency)})</td><td class="num">${money(totals.total)}</td></tr>`,
  ]
    .filter(Boolean)
    .join('');

  const footer = [company.name, company.taxId && `Tax ID ${company.taxId}`, company.email].filter(Boolean).map(esc).join(' · ');
  const by = company.name ? esc(company.name) : 'Service provider';

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${esc(proposal.number)} · ${esc(proposal.title)}</title>
<style>
  @page { size: A4; margin: 16mm 15mm 18mm; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body { font: 10pt/1.5 -apple-system, "Helvetica Neue", Helvetica, Arial, sans-serif; color: #1f2430; }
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
  .title { margin: 22px 0 4px; font-size: 17pt; font-weight: 700; letter-spacing: -0.2px; }
  .parties { display: flex; gap: 24px; margin: 14px 0 22px; }
  .parties > div { flex: 1; }
  .amount { text-align: right; padding: 12px 14px; border-radius: 6px; background: #f3f4f6; }
  .amount .big { font-size: 17pt; font-weight: 700; }
  .block { margin: 0 0 16px; page-break-inside: auto; }
  .block h2 { margin: 0 0 6px; padding-bottom: 4px; border-bottom: 1px solid #e5e7eb; font-size: 11.5pt; font-weight: 700; }
  .block p { margin: 0 0 7px; color: #2f3542; }
  h2.pricing { margin: 22px 0 6px; font-size: 11.5pt; font-weight: 700; }
  table { border-collapse: collapse; }
  .items { width: 100%; }
  .items th { padding: 7px 8px; background: #f3f4f6; color: #4b5263; font-size: 7.5pt; font-weight: 700; letter-spacing: 0.06em; text-align: left; text-transform: uppercase; }
  .items td { padding: 9px 8px; border-bottom: 1px solid #e5e7eb; vertical-align: top; }
  .items tr { page-break-inside: avoid; }
  .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .items th.num { text-align: right; }
  .desc { width: 52%; }
  .summary { display: flex; justify-content: flex-end; margin-top: 14px; page-break-inside: avoid; }
  .summary table { min-width: 46%; }
  .summary td { padding: 5px 8px; }
  .summary .due td { border-top: 1px solid #d1d5db; background: #1f2430; color: #fff; font-weight: 700; font-size: 11pt; }
  .validity { margin-top: 18px; padding: 10px 12px; border: 1px solid #e5e7eb; border-radius: 6px; color: #4b5263; page-break-inside: avoid; }
  .accept { margin-top: 30px; page-break-inside: avoid; }
  .accept p { margin: 0 0 18px; color: #4b5263; }
  .signs { display: flex; gap: 32px; }
  .signs > div { flex: 1; }
  .sign-line { height: 34px; border-bottom: 1px solid #1f2430; }
  .sign-row { display: flex; gap: 16px; margin-top: 18px; }
  .sign-row > div { flex: 1; }
  .caption { margin-top: 4px; color: #6b7280; font-size: 8pt; }
  footer { margin-top: 36px; padding-top: 10px; border-top: 1px solid #e5e7eb; color: #9ca3af; font-size: 8pt; text-align: center; }
</style></head>
<body>
  <header>
    <div class="from">
      ${company.name ? `<div class="biz">${esc(company.name)}</div>` : ''}
      ${from}
    </div>
    <div class="doc">
      <h1>PROPOSAL</h1>
      <table class="meta">
        <tr><td>Proposal no.</td><td>${esc(proposal.number)}</td></tr>
        <tr><td>Date</td><td>${esc(formatDay(proposal.issueDate))}</td></tr>
        <tr><td>Valid until</td><td>${esc(formatDay(proposal.validUntil))}</td></tr>
      </table>
    </div>
  </header>
  <div class="title">${esc(proposal.title)}</div>
  <section class="parties">
    <div><div class="label">Prepared for</div>${preparedFor}</div>
    ${project ? `<div><div class="label">Project</div><div>${esc(project.name)}</div></div>` : ''}
    <div class="amount">
      <div class="label">Total</div>
      <div class="big">${money(totals.total)}</div>
    </div>
  </section>
  ${sections}
  <h2 class="pricing">Pricing</h2>
  <table class="items">
    <thead><tr><th>Description</th><th class="num">Qty</th><th class="num">Unit price</th><th class="num">Tax</th><th class="num">Amount</th></tr></thead>
    <tbody>${items}</tbody>
  </table>
  <div class="summary"><table>${summary}</table></div>
  <div class="validity">This proposal is valid until <strong>${esc(formatDay(proposal.validUntil))}</strong>. Prices are in ${esc(proposal.currency)}.</div>
  <section class="accept">
    <div class="label">Acceptance</div>
    <p>To accept this proposal, sign below and return a copy to ${company.name ? esc(company.name) : 'us'}${company.email ? ` at ${esc(company.email)}` : ''}.</p>
    <div class="signs">
      <div>
        <div class="sign-line"></div>
        <div class="caption">Signature — ${esc(client.name)}${client.company && client.company !== client.name ? `, ${esc(client.company)}` : ''}</div>
        <div class="sign-row"><div><div class="sign-line"></div><div class="caption">Name</div></div><div><div class="sign-line"></div><div class="caption">Date</div></div></div>
      </div>
      <div>
        <div class="sign-line"></div>
        <div class="caption">Signature — ${by}</div>
        <div class="sign-row"><div><div class="sign-line"></div><div class="caption">Name</div></div><div><div class="sign-line"></div><div class="caption">Date</div></div></div>
      </div>
    </div>
  </section>
  ${footer ? `<footer>${footer}</footer>` : ''}
</body></html>`;
}
