// Small, pure helpers for validating values that arrive over IPC or from web pages.

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const isWebUrl = (url: unknown): boolean => /^https?:\/\//i.test(String(url ?? ''));

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

/** Favicons are kept as http(s) URLs, or small data: URLs that some sites use. */
export function cleanFavicon(url: unknown): string | null {
  const value = String(url ?? '');
  return isWebUrl(value) || (/^data:image\//i.test(value) && value.length < 20000) ? value : null;
}

/** Coerces anything to a string no longer than `max`. */
export const clip = (value: unknown, max: number): string => String(value ?? '').slice(0, max);

/** YYYY-MM-DD in local time. */
export const localDay = (date = new Date()): string => date.toLocaleDateString('en-CA');

export const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);
