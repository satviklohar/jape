// Money is always an integer number of minor units (cents, paise…). These helpers convert to and
// from what people type and read, without ever doing arithmetic on fractional amounts.

export const CURRENCIES = {
  USD: { decimals: 2, name: 'US dollar' },
  EUR: { decimals: 2, name: 'Euro' },
  GBP: { decimals: 2, name: 'British pound' },
  INR: { decimals: 2, name: 'Indian rupee' },
  CAD: { decimals: 2, name: 'Canadian dollar' },
  AUD: { decimals: 2, name: 'Australian dollar' },
  NZD: { decimals: 2, name: 'New Zealand dollar' },
  CHF: { decimals: 2, name: 'Swiss franc' },
  SGD: { decimals: 2, name: 'Singapore dollar' },
  JPY: { decimals: 0, name: 'Japanese yen' },
} as const;

export type CurrencyCode = keyof typeof CURRENCIES;
export const CURRENCY_CODES = Object.keys(CURRENCIES) as CurrencyCode[];

export const isCurrency = (code: unknown): code is CurrencyCode => typeof code === 'string' && Object.hasOwn(CURRENCIES, code);

export const decimalsOf = (code: string): number => (isCurrency(code) ? CURRENCIES[code].decimals : 2);

/** Largest amount we accept anywhere (keeps every sum far below Number.MAX_SAFE_INTEGER). */
export const MAX_MINOR = 1_000_000_000_000; // 10 billion in a 2-decimal currency

/**
 * Parses what someone typed ('1,234.50', '$99', '12', '12,50') into minor units for `currency`.
 * Returns null for anything that isn't a non-negative amount with at most the currency's decimals.
 */
export function parseMoney(text: string, currency: string): number | null {
  const decimals = decimalsOf(currency);
  let cleaned = String(text ?? '')
    .trim()
    .replace(/^[^\d.,-]+/, '') // leading currency symbol or code (a minus sign stays, and fails below)
    .replace(/[\s_']/g, '');
  // A lone comma followed by 1–2 digits is a decimal comma ('12,50'); otherwise commas group thousands.
  if (decimals > 0 && !cleaned.includes('.') && /^\d*,\d{1,2}$/.test(cleaned)) cleaned = cleaned.replace(',', '.');
  cleaned = cleaned.replace(/,/g, '');
  if (!cleaned) return null;
  const m = /^(\d*)(?:\.(\d*))?$/.exec(cleaned);
  if (!m || !(m[1] || m[2])) return null; // '.5' is fine, '.' is not
  const frac = m[2] ?? '';
  if (frac.length > decimals) return null;
  const minor = Number((m[1] || '0') + frac.padEnd(decimals, '0'));
  return Number.isSafeInteger(minor) && minor <= MAX_MINOR ? minor : null;
}

/** Minor units → plain editable text: 123450 → '1234.50' (no grouping, no symbol). */
export function minorToInput(minor: number, currency: string): string {
  const decimals = decimalsOf(currency);
  const sign = minor < 0 ? '-' : '';
  const digits = String(Math.abs(Math.trunc(minor))).padStart(decimals + 1, '0');
  if (!decimals) return sign + digits;
  return `${sign}${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`;
}

/** Minor units → display text with symbol and grouping, e.g. '$1,234.50' or '₹1,234.50'. */
export function formatMoney(minor: number, currency: string): string {
  const decimals = decimalsOf(currency);
  try {
    // Converting the exact decimal string (not minor / 100) to a Number keeps display exact.
    return new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(
      Number(minorToInput(minor, currency)),
    );
  } catch {
    return `${minorToInput(minor, currency)} ${currency}`;
  }
}

/**
 * Integer division rounded half away from zero, done in BigInt so products like
 * quantity × price never lose precision.
 */
export function roundDiv(numerator: bigint, denominator: bigint): bigint {
  const negative = numerator < 0n !== denominator < 0n;
  const n = numerator < 0n ? -numerator : numerator;
  const d = denominator < 0n ? -denominator : denominator;
  const q = (n * 2n + d) / (d * 2n);
  return negative ? -q : q;
}
