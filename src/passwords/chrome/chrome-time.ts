// Chrome stores times as microseconds since 1601-01-01 UTC (the Windows FILETIME epoch).

/** Milliseconds between 1601-01-01 and 1970-01-01. */
export const CHROME_EPOCH_OFFSET_MS = 11644473600000n;

/**
 * Converts a Chrome timestamp (number, bigint or the decimal string used in the Bookmarks file) to
 * JavaScript milliseconds. Returns null for 0, junk, or times before 1970 / far in the future.
 * Uses bigint because Chrome values (~1.3e16) are beyond Number's exact integer range.
 */
export function chromeTimeToMs(value: unknown): number | null {
  let micros: bigint;
  try {
    if (typeof value === 'bigint') micros = value;
    else if (typeof value === 'number' && Number.isFinite(value)) micros = BigInt(Math.trunc(value));
    else if (typeof value === 'string' && /^\d{1,20}$/.test(value)) micros = BigInt(value);
    else return null;
  } catch {
    return null;
  }
  if (micros <= 0n) return null;
  const ms = micros / 1000n - CHROME_EPOCH_OFFSET_MS;
  // Reject anything before 1970 or after the year 3000.
  if (ms <= 0n || ms > 32503680000000n) return null;
  return Number(ms);
}
