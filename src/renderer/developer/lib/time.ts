// Unix timestamp ↔ date conversion for the Utilities tab.

export interface ParsedTime {
  ms: number;
  seconds: number;
  iso: string;
  local: string;
  relative: string;
  /** How the input was read. */
  readAs: 'seconds' | 'milliseconds' | 'date';
}

const MAX_MS = 8.64e15; // the largest date JavaScript can represent

/**
 * Accepts Unix seconds, Unix milliseconds (numbers with 12+ digits are read as ms) or any date
 * string Date can parse (ISO 8601 recommended).
 */
export function parseTimestamp(input: string, now = Date.now()): ParsedTime {
  const text = input.trim();
  if (!text) throw new Error('Enter a Unix timestamp or a date.');
  let ms: number;
  let readAs: ParsedTime['readAs'];
  if (/^-?\d+(\.\d+)?$/.test(text)) {
    const n = Number(text);
    const digits = text.replace(/^-/, '').split('.')[0].length;
    readAs = digits >= 12 ? 'milliseconds' : 'seconds';
    ms = readAs === 'seconds' ? n * 1000 : n;
  } else {
    ms = Date.parse(text);
    readAs = 'date';
    if (Number.isNaN(ms)) throw new Error(`Couldn't read "${text}" as a date. Try ISO 8601, e.g. 2024-05-01T12:30:00Z.`);
  }
  if (!Number.isFinite(ms) || Math.abs(ms) > MAX_MS) throw new Error('That timestamp is outside the range of dates JavaScript supports.');
  const date = new Date(ms);
  return {
    ms: Math.round(ms),
    seconds: Math.floor(ms / 1000),
    iso: date.toISOString(),
    local: date.toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'long' }),
    relative: formatRelative(ms, now),
    readAs,
  };
}

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 24 * 3600 * 1000],
  ['month', 30 * 24 * 3600 * 1000],
  ['week', 7 * 24 * 3600 * 1000],
  ['day', 24 * 3600 * 1000],
  ['hour', 3600 * 1000],
  ['minute', 60 * 1000],
  ['second', 1000],
];

/** "3 hours ago", "in 2 days", "now". */
export function formatRelative(ms: number, now = Date.now()): string {
  const diff = ms - now;
  if (Math.abs(diff) < 1000) return 'now';
  const fmt = new Intl.RelativeTimeFormat('en', { numeric: 'always' });
  for (const [unit, size] of UNITS) {
    if (Math.abs(diff) >= size || unit === 'second') return fmt.format(Math.trunc(diff / size), unit);
  }
  return 'now';
}
