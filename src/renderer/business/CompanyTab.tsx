import { useEffect, useState } from 'react';
import { browser } from '../bridge';
import { Card, ErrorNote, Field, Spinner, useAsync } from '../components';
import { formatInvoiceNumber } from '../../business/invoice-math';
import { CURRENCIES, CURRENCY_CODES, minorToInput, parseMoney } from '../../business/money';
import type { Company } from '../../business/types';
import { api } from './api';
import { LoadError } from './ClientsTab';
import { useAction, useBiz } from './shared';

type Form = Omit<Company, 'defaultDueDays' | 'defaultValidDays' | 'defaultHourlyRate'> & { defaultDueDays: string; defaultValidDays: string; defaultHourlyRate: string };
const toForm = (c: Company): Form => ({
  ...c,
  defaultDueDays: String(c.defaultDueDays),
  defaultValidDays: String(c.defaultValidDays),
  defaultHourlyRate: c.defaultHourlyRate ? minorToInput(c.defaultHourlyRate, c.defaultCurrency) : '',
});

export function CompanyTab() {
  const biz = useBiz();
  const loaded = useAsync(() => api.getCompany(), []);
  const next = useAsync(() => api.nextInvoiceNumber(), [biz.version]);
  const nextProposal = useAsync(() => api.nextProposalNumber(), [biz.version]);
  const [form, setForm] = useState<Form | null>(null);
  const [saved, setSaved] = useState<Form | null>(null);
  const save = useAction();

  useEffect(() => {
    if (loaded.data && !form) {
      setForm(toForm(loaded.data));
      setSaved(toForm(loaded.data));
    }
  }, [loaded.data, form]);

  if (!form) return loaded.loading ? <Spinner label="Loading business details…" /> : <LoadError error={loaded.error} retry={loaded.reload} />;

  const dirty = JSON.stringify(form) !== JSON.stringify(saved);
  const set = (patch: Partial<Form>) => setForm((f) => (f ? { ...f, ...patch } : f));

  const onSave = async () => {
    const days = Number(form.defaultDueDays);
    if (!Number.isInteger(days) || days < 0 || days > 365) {
      save.setError('Default payment window must be a whole number of days between 0 and 365.');
      return;
    }
    const validDays = Number(form.defaultValidDays);
    if (!Number.isInteger(validDays) || validDays < 1 || validDays > 365) {
      save.setError('Proposal validity must be a whole number of days between 1 and 365.');
      return;
    }
    const rate = form.defaultHourlyRate.trim() ? parseMoney(form.defaultHourlyRate, form.defaultCurrency) : 0;
    if (rate == null) {
      save.setError(`Default hourly rate "${form.defaultHourlyRate}" isn't a valid ${form.defaultCurrency} amount.`);
      return;
    }
    const res = await save.run('save', () => api.setCompany({ ...form, defaultDueDays: days, defaultValidDays: validDays, defaultHourlyRate: rate }));
    if (!res.ok) return;
    setForm(toForm(res.value));
    setSaved(toForm(res.value));
    biz.setCompany(res.value);
    biz.changed();
    browser().toast('Business details saved');
  };

  // The sequence number comes from the server; the preview swaps in the prefix being typed.
  const seq = next.data?.seq ?? 1;

  return (
    <form
      className="wk-stack biz-company"
      onSubmit={(e) => {
        e.preventDefault();
        onSave();
      }}
    >
      <div className="wk-grid two">
        <Card title="Your business">
          <div className="biz-form">
            <Field label="Business name" hint="Shown at the top of every invoice.">
              <input className="wk-input" value={form.name} maxLength={200} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Ada Lovelace Design" />
            </Field>
            <Field label="Address">
              <textarea className="wk-textarea biz-short" value={form.address} maxLength={1000} onChange={(e) => set({ address: e.target.value })} placeholder={'Street\nCity, postcode\nCountry'} />
            </Field>
            <div className="wk-grid two">
              <Field label="Email">
                <input className="wk-input" type="email" value={form.email} maxLength={254} onChange={(e) => set({ email: e.target.value })} />
              </Field>
              <Field label="Phone">
                <input className="wk-input" type="tel" value={form.phone} maxLength={40} onChange={(e) => set({ phone: e.target.value })} />
              </Field>
            </div>
            <div className="wk-grid two">
              <Field label="Website">
                <input className="wk-input" value={form.website} maxLength={2000} onChange={(e) => set({ website: e.target.value })} placeholder="example.com" />
              </Field>
              <Field label="Tax ID" hint="VAT, GST, EIN… whatever applies to you.">
                <input className="wk-input" value={form.taxId} maxLength={100} onChange={(e) => set({ taxId: e.target.value })} />
              </Field>
            </div>
          </div>
        </Card>

        <Card title="Invoice defaults">
          <div className="biz-form">
            <div className="wk-grid two">
              <Field label="Invoice number prefix" hint={<>Next invoice: <strong>{formatInvoiceNumber(form.invoicePrefix.trim(), seq)}</strong></>}>
                <input className="wk-input" value={form.invoicePrefix} maxLength={12} onChange={(e) => set({ invoicePrefix: e.target.value })} placeholder="INV-" />
              </Field>
              <Field label="Default currency">
                <select className="wk-select" value={form.defaultCurrency} onChange={(e) => set({ defaultCurrency: e.target.value })}>
                  {CURRENCY_CODES.map((c) => (
                    <option key={c} value={c}>
                      {c} — {CURRENCIES[c].name}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <Field label="Payment window (days)" hint="New invoices are due this many days after they're issued.">
              <input className="wk-input" inputMode="numeric" value={form.defaultDueDays} onChange={(e) => set({ defaultDueDays: e.target.value })} />
            </Field>
            <Field label="Default payment terms" hint="Pre-filled on new invoices: bank details, accepted payment methods, late-fee policy.">
              <textarea className="wk-textarea" value={form.paymentTerms} maxLength={2000} onChange={(e) => set({ paymentTerms: e.target.value })} placeholder={'Payment due within 14 days.\nBank: …\nIBAN: …'} />
            </Field>
            <p className="wk-muted wk-small">Numbers are never reused, even if you delete an invoice. Changing the prefix only affects new invoices.</p>
          </div>
        </Card>
      </div>

      <div className="wk-grid two">
        <Card title="Proposal defaults">
          <div className="biz-form">
            <div className="wk-grid two">
              <Field label="Proposal number prefix" hint={<>Next proposal: <strong>{formatInvoiceNumber(form.proposalPrefix.trim(), nextProposal.data?.seq ?? 1)}</strong></>}>
                <input className="wk-input" value={form.proposalPrefix} maxLength={12} onChange={(e) => set({ proposalPrefix: e.target.value })} placeholder="QUO-" />
              </Field>
              <Field label="Valid for (days)" hint="How long new proposals stay valid.">
                <input className="wk-input" inputMode="numeric" value={form.defaultValidDays} onChange={(e) => set({ defaultValidDays: e.target.value })} />
              </Field>
            </div>
          </div>
        </Card>
        <Card title="Time tracking">
          <div className="biz-form">
            <Field label={`Default hourly rate (${form.defaultCurrency})`} hint={`Used for time on projects without their own rate that bill in ${form.defaultCurrency}. Leave empty for none.`}>
              <input className="wk-input" inputMode="decimal" placeholder="0.00" value={form.defaultHourlyRate} onChange={(e) => set({ defaultHourlyRate: e.target.value })} />
            </Field>
          </div>
        </Card>
      </div>
      <ErrorNote error={save.error} />
      <div className="wk-row end">
        {dirty && (
          <button type="button" className="wk-btn ghost" onClick={() => setForm(saved)} disabled={!!save.busy}>
            Discard changes
          </button>
        )}
        <button className="wk-btn primary" disabled={!dirty || !!save.busy}>
          {save.busy ? <Spinner /> : 'Save business details'}
        </button>
      </div>
    </form>
  );
}
