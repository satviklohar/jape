// Invoice totals, all in integer minor units. Pure, shared with the renderer so the editor's live
// preview always matches what gets saved and printed.

import type { DiscountType, InvoiceDisplayStatus, InvoiceItem, InvoiceStatus } from './types';
import { roundDiv } from './money';

/** Quantities and percentages carry up to 3 decimals; we work with them ×1000 as integers. */
export const toMilli = (value: number): number => Math.round(value * 1000);

export interface TaxLine {
  /** Percent, e.g. 7.5 */
  rate: number;
  /** Taxable amount after discount, minor units. */
  base: number;
  tax: number;
}

export interface InvoiceTotals {
  /** quantity × unit price for each item (before discount and tax). */
  lines: number[];
  subtotal: number;
  discount: number;
  /** Tax grouped by rate, for the printed summary. Rates of 0% are left out. */
  taxes: TaxLine[];
  tax: number;
  total: number;
}

/** quantity × unit price, rounded to the nearest minor unit. */
export function lineAmount(item: Pick<InvoiceItem, 'quantity' | 'unitPrice'>): number {
  return Number(roundDiv(BigInt(toMilli(item.quantity)) * BigInt(Math.trunc(item.unitPrice)), 1000n));
}

/**
 * Spreads `amount` over `weights` in proportion, using the largest-remainder method so the
 * shares are whole minor units that add up to exactly `amount`.
 */
export function allocate(amount: number, weights: number[]): number[] {
  const total = weights.reduce((a, b) => a + b, 0);
  if (!amount || !total) return weights.map(() => 0);
  const big = BigInt(amount);
  const bigTotal = BigInt(total);
  const shares = weights.map((w) => (big * BigInt(w)) / bigTotal);
  const rema = weights.map((w, i) => ({ i, r: (big * BigInt(w)) % bigTotal }));
  let left = amount - shares.reduce((a, b) => a + Number(b), 0);
  rema.sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
  for (const { i } of rema) {
    if (left <= 0) break;
    shares[i] += 1n;
    left--;
  }
  return shares.map(Number);
}

/**
 * Totals for an invoice. The discount comes off before tax (it lowers the taxable amount), and is
 * shared across the lines in proportion to their amounts so each line's own tax rate applies to
 * its discounted amount. Tax is rounded per line.
 */
export function computeTotals(items: Pick<InvoiceItem, 'quantity' | 'unitPrice' | 'taxRate'>[], discountType: DiscountType, discountValue: number): InvoiceTotals {
  const lines = items.map(lineAmount);
  const subtotal = lines.reduce((a, b) => a + b, 0);
  let discount = 0;
  if (discountType === 'percent') discount = Number(roundDiv(BigInt(subtotal) * BigInt(toMilli(discountValue)), 100_000n));
  else if (discountType === 'amount') discount = Math.trunc(discountValue);
  discount = Math.min(Math.max(discount, 0), subtotal);

  const shares = allocate(discount, lines);
  const byRate = new Map<number, TaxLine>();
  let tax = 0;
  items.forEach((item, i) => {
    const rateMilli = toMilli(item.taxRate);
    if (rateMilli <= 0) return;
    const base = lines[i] - shares[i];
    const lineTax = Number(roundDiv(BigInt(base) * BigInt(rateMilli), 100_000n));
    tax += lineTax;
    const entry = byRate.get(rateMilli) ?? { rate: rateMilli / 1000, base: 0, tax: 0 };
    entry.base += base;
    entry.tax += lineTax;
    byRate.set(rateMilli, entry);
  });
  const taxes = [...byRate.entries()].sort((a, b) => a[0] - b[0]).map(([, t]) => t);
  return { lines, subtotal, discount, taxes, tax, total: subtotal - discount + tax };
}

/** A sent invoice whose due date has passed is overdue; drafts and paid invoices never are. */
export function displayStatus(invoice: { status: InvoiceStatus; dueDate: string }, today: string): InvoiceDisplayStatus {
  return invoice.status === 'sent' && invoice.dueDate < today ? 'overdue' : invoice.status;
}

/** 'INV-' + 7 → 'INV-0007' (at least 4 digits). */
export const formatInvoiceNumber = (prefix: string, seq: number): string => `${prefix}${String(seq).padStart(4, '0')}`;
