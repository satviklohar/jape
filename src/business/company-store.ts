import type { KeyValueStore } from '../database/kv';
import { isCurrency } from './money';
import { DEFAULT_COMPANY, type Company } from './types';
import { decimal, email, fail, minor, phone, record, text, webUrl } from './validate';

export const COMPANY_KEY = 'biz.company';

export { DEFAULT_COMPANY };

/** Validates a full set of business details (throws BizError with a user-facing message). */
export function cleanCompany(input: unknown): Company {
  const c = record(input);
  const invoicePrefix = text(c.invoicePrefix, 'Invoice prefix', 12);
  if (!/^[A-Za-z0-9._/#-]*$/.test(invoicePrefix)) fail('Invoice prefix can only use letters, digits and . _ / # - characters.');
  const proposalPrefix = text(c.proposalPrefix ?? DEFAULT_COMPANY.proposalPrefix, 'Proposal prefix', 12);
  if (!/^[A-Za-z0-9._/#-]*$/.test(proposalPrefix)) fail('Proposal prefix can only use letters, digits and . _ / # - characters.');
  if (!isCurrency(c.defaultCurrency)) fail('Pick a supported default currency.');
  return {
    name: text(c.name, 'Business name', 200),
    address: text(c.address, 'Address', 1000, { multiline: true }),
    email: email(c.email),
    phone: phone(c.phone),
    website: webUrl(c.website),
    taxId: text(c.taxId, 'Tax ID', 100),
    invoicePrefix,
    defaultCurrency: c.defaultCurrency,
    defaultDueDays: decimal(c.defaultDueDays ?? 14, 'Default due days', { min: 0, max: 365, places: 0 }),
    paymentTerms: text(c.paymentTerms, 'Payment terms', 2000, { multiline: true }),
    proposalPrefix,
    defaultValidDays: decimal(c.defaultValidDays ?? DEFAULT_COMPANY.defaultValidDays, 'Proposal validity', { min: 1, max: 365, places: 0 }),
    defaultHourlyRate: minor(c.defaultHourlyRate ?? 0, 'Default hourly rate'),
  };
}

export function createCompanyStore(kv: KeyValueStore) {
  return {
    get(): Company {
      const stored = kv.get<unknown>(COMPANY_KEY, null);
      try {
        return stored ? cleanCompany({ ...DEFAULT_COMPANY, ...record(stored) }) : { ...DEFAULT_COMPANY };
      } catch {
        return { ...DEFAULT_COMPANY }; // a corrupted value never breaks the workspace
      }
    },
    set(input: unknown): Company {
      const company = cleanCompany(input);
      kv.set(COMPANY_KEY, company);
      return company;
    },
    /** True once the user has saved their business details at least once. */
    isSet: (): boolean => kv.get<unknown>(COMPANY_KEY, null) != null,
  };
}
export type CompanyStore = ReturnType<typeof createCompanyStore>;
