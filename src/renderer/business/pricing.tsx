import { Plus, X } from 'lucide-react';
// Line items, discount and totals: the pricing part of the invoice and proposal editors. The
// maths is invoice-math's computeTotals, so the live preview matches what gets saved and printed.

import { Field } from '../components';
import { computeTotals, type InvoiceTotals } from '../../business/invoice-math';
import { CURRENCIES, formatMoney, minorToInput, parseMoney } from '../../business/money';
import type { DiscountType, InvoiceItem } from '../../business/types';

export type ItemForm = { description: string; quantity: string; unitPrice: string; taxRate: string };
export type PricingForm = { currency: string; items: ItemForm[]; discountType: DiscountType; discountValue: string };

export const MAX_LINES = 100;

export const blankItem = (): ItemForm => ({ description: '', quantity: '1', unitPrice: '', taxRate: '' });

export const itemsToForm = (items: InvoiceItem[], currency: string): ItemForm[] =>
  items.map((it) => ({ description: it.description, quantity: String(it.quantity), unitPrice: minorToInput(it.unitPrice, currency), taxRate: it.taxRate ? String(it.taxRate) : '' }));

export const discountToForm = (type: DiscountType, value: number, currency: string): string =>
  type === 'amount' ? minorToInput(value, currency) : type === 'percent' ? String(value) : '';

export const num = (s: string) => (s.trim() === '' ? NaN : Number(s.trim().replace(',', '.')));

/** Turns the typed items and discount into what the main process expects, or says what's wrong. */
export function parsePricing(form: PricingForm): { items: InvoiceItem[]; discountValue: number } | { error: string } {
  const items: InvoiceItem[] = [];
  for (const [i, it] of form.items.entries()) {
    const n = `Line ${i + 1}`;
    if (!it.description.trim()) return { error: `${n}: add a description.` };
    const quantity = num(it.quantity);
    if (!(quantity > 0)) return { error: `${n}: quantity must be a number above 0.` };
    const unitPrice = parseMoney(it.unitPrice || '0', form.currency);
    if (unitPrice == null) return { error: `${n}: "${it.unitPrice}" isn't a valid ${form.currency} amount.` };
    const taxRate = it.taxRate.trim() ? num(it.taxRate.replace('%', '')) : 0;
    if (!(taxRate >= 0 && taxRate <= 100)) return { error: `${n}: tax must be a percentage between 0 and 100.` };
    items.push({ description: it.description, quantity, unitPrice, taxRate });
  }
  if (!items.length) return { error: 'Add at least one line item.' };
  let discountValue = 0;
  if (form.discountType === 'percent') {
    discountValue = num(form.discountValue);
    if (!(discountValue >= 0 && discountValue <= 100)) return { error: 'Discount must be a percentage between 0 and 100.' };
  } else if (form.discountType === 'amount') {
    const v = parseMoney(form.discountValue || '0', form.currency);
    if (v == null) return { error: `Discount "${form.discountValue}" isn't a valid amount.` };
    discountValue = v;
  }
  return { items, discountValue };
}

/** Live totals while typing: invalid numbers count as 0. */
export function previewTotals(form: PricingForm): InvoiceTotals {
  const items = form.items.map((it) => ({
    quantity: Math.max(0, Math.round((num(it.quantity) || 0) * 1000) / 1000),
    unitPrice: parseMoney(it.unitPrice, form.currency) ?? 0,
    taxRate: Math.min(100, Math.max(0, num(it.taxRate.replace('%', '')) || 0)),
  }));
  const dv = form.discountType === 'amount' ? (parseMoney(form.discountValue, form.currency) ?? 0) : Math.min(100, Math.max(0, num(form.discountValue) || 0));
  return computeTotals(items, form.discountType, dv);
}

/** Formats minor units in the form's currency (falling back to USD for an unknown code). */
export const moneyIn = (currency: string) => (minor: number) => formatMoney(minor, CURRENCIES[currency as keyof typeof CURRENCIES] ? currency : 'USD');

export function LineItemsEditor({ form, totals, onChange }: { form: PricingForm; totals: InvoiceTotals; onChange: (patch: Partial<PricingForm>) => void }) {
  const money = moneyIn(form.currency);
  const setItem = (i: number, patch: Partial<ItemForm>) => onChange({ items: form.items.map((it, j) => (j === i ? { ...it, ...patch } : it)) });
  return (
    <div className="biz-items">
      <table className="wk-table">
        <thead>
          <tr>
            <th>Description</th>
            <th className="num biz-w-qty">Qty</th>
            <th className="num biz-w-price">Unit price</th>
            <th className="num biz-w-tax">Tax %</th>
            <th className="num biz-w-amt">Amount</th>
            <th aria-label="Remove" />
          </tr>
        </thead>
        <tbody>
          {form.items.map((it, i) => (
            <tr key={i}>
              <td>
                <textarea className="wk-textarea biz-item-desc" rows={1} placeholder="What you did or sold" value={it.description} maxLength={500} onChange={(e) => setItem(i, { description: e.target.value })} aria-label={`Line ${i + 1} description`} />
              </td>
              <td>
                <input className="wk-input num" inputMode="decimal" value={it.quantity} onChange={(e) => setItem(i, { quantity: e.target.value })} aria-label={`Line ${i + 1} quantity`} />
              </td>
              <td>
                <input className="wk-input num" inputMode="decimal" placeholder="0.00" value={it.unitPrice} onChange={(e) => setItem(i, { unitPrice: e.target.value })} aria-label={`Line ${i + 1} unit price`} />
              </td>
              <td>
                <input className="wk-input num" inputMode="decimal" placeholder="0" value={it.taxRate} onChange={(e) => setItem(i, { taxRate: e.target.value })} aria-label={`Line ${i + 1} tax percent`} />
              </td>
              <td className="num">{money(totals.lines[i] ?? 0)}</td>
              <td>
                <button type="button" className="wk-btn ghost small" disabled={form.items.length === 1} onClick={() => onChange({ items: form.items.filter((_, j) => j !== i) })} aria-label={`Remove line ${i + 1}`}>
                  <X size={14} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button type="button" className="wk-btn small" onClick={() => onChange({ items: [...form.items, blankItem()] })} disabled={form.items.length >= MAX_LINES}>
        <Plus size={14} />
        Add line
      </button>
    </div>
  );
}

export function DiscountFields({ form, onChange }: { form: PricingForm; onChange: (patch: Partial<PricingForm>) => void }) {
  return (
    <div className="wk-grid two">
      <Field label="Discount">
        <select className="wk-select" value={form.discountType} onChange={(e) => onChange({ discountType: e.target.value as DiscountType, discountValue: '' })}>
          <option value="none">No discount</option>
          <option value="percent">Percentage (%)</option>
          <option value="amount">Fixed amount ({form.currency})</option>
        </select>
      </Field>
      {form.discountType !== 'none' && (
        <Field label={form.discountType === 'percent' ? 'Discount %' : `Discount (${form.currency})`} hint="Taken off before tax">
          <input className="wk-input" inputMode="decimal" value={form.discountValue} onChange={(e) => onChange({ discountValue: e.target.value })} />
        </Field>
      )}
    </div>
  );
}

export function TotalsTable({ totals, currency }: { totals: InvoiceTotals; currency: string }) {
  const money = moneyIn(currency);
  return (
    <table className="biz-totals">
      <tbody>
        <tr>
          <td>Subtotal</td>
          <td className="num">{money(totals.subtotal)}</td>
        </tr>
        {totals.discount > 0 && (
          <tr>
            <td>Discount</td>
            <td className="num">−{money(totals.discount)}</td>
          </tr>
        )}
        {totals.taxes.map((t) => (
          <tr key={t.rate}>
            <td>Tax {t.rate}%</td>
            <td className="num">{money(t.tax)}</td>
          </tr>
        ))}
        <tr className="total">
          <td>Total</td>
          <td className="num">{money(totals.total)}</td>
        </tr>
      </tbody>
    </table>
  );
}
