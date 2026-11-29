// Field validation for everything the Business IPC receives. Values come from the renderer and are
// treated as untrusted: each helper either returns a clean value or throws a BizError whose
// message is safe to show to the user as-is.

import { isDay } from './dates';
import { MAX_MINOR } from './money';

export class BizError extends Error {
  override name = 'BizError';
}

export function fail(message: string): never {
  throw new BizError(message);
}

export function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail('Invalid data.');
  return value as Record<string, unknown>;
}

// C0 control characters other than tab and newline (and DEL) never belong in user text.
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/g;

/** A trimmed string of at most `max` characters. Single-line fields have newlines flattened. */
export function text(value: unknown, label: string, max: number, opts: { required?: boolean; multiline?: boolean } = {}): string {
  if (value == null) value = '';
  if (typeof value !== 'string' && typeof value !== 'number') fail(`${label} must be text.`);
  let s = String(value).replace(/\r\n?/g, '\n').replace(CONTROL, '');
  if (!opts.multiline) s = s.replace(/[\n\t]+/g, ' ');
  s = s.trim();
  if (opts.required && !s) fail(`${label} is required.`);
  if (s.length > max) fail(`${label} is too long (at most ${max} characters).`);
  return s;
}

const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/;

export function email(value: unknown, label = 'Email'): string {
  const s = text(value, label, 254);
  if (s && !EMAIL_RE.test(s)) fail(`${label} doesn't look like an email address.`);
  return s;
}

export function phone(value: unknown, label = 'Phone'): string {
  const s = text(value, label, 40);
  if (s && !/^[0-9+()\-.\s/#*,;xXextEXT]+$/.test(s)) fail(`${label} can only contain digits, spaces and + ( ) - . characters.`);
  return s;
}

/**
 * An http(s) URL, or ''. A bare domain like 'example.com' gets https:// added; any other scheme
 * (javascript:, file:, data:…) is rejected.
 */
export function webUrl(value: unknown, label = 'Website', opts: { required?: boolean } = {}): string {
  let s = text(value, label, 2000, { required: opts.required });
  if (!s) return '';
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s) && /^[\w-]+(\.[\w-]+)+(:\d+)?([/?#].*)?$/.test(s)) s = `https://${s}`;
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    fail(`${label} must be a web address like https://example.com.`);
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !url.hostname) fail(`${label} must start with http:// or https://.`);
  return url.href;
}

/** A YYYY-MM-DD date, or null when empty (unless required). */
export function day(value: unknown, label: string, opts: { required?: boolean } = {}): string | null {
  if (value == null || value === '') {
    if (opts.required) fail(`${label} is required.`);
    return null;
  }
  if (!isDay(value)) fail(`${label} must be a valid date (YYYY-MM-DD).`);
  return value;
}

export function oneOf<T extends string>(value: unknown, allowed: readonly T[], label: string, fallback?: T): T {
  if ((value == null || value === '') && fallback !== undefined) return fallback;
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) fail(`${label} must be one of: ${allowed.join(', ')}.`);
  return value as T;
}

/** A database id: a positive safe integer. */
export function id(value: unknown, label = 'id'): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) fail(`Invalid ${label}.`);
  return value;
}

/** An optional reference: null, undefined, '' or 0 mean "none". */
export function optionalId(value: unknown, label = 'id'): number | null {
  if (value == null || value === '' || value === 0) return null;
  return id(value, label);
}

/** A finite decimal within [min, max] with at most `places` decimal places. */
export function decimal(value: unknown, label: string, opts: { min: number; max: number; places?: number }): number {
  const places = opts.places ?? 3;
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) fail(`${label} must be a number.`);
  if (n < opts.min || n > opts.max) fail(`${label} must be between ${opts.min} and ${opts.max}.`);
  const scale = 10 ** places;
  if (Math.abs(Math.round(n * scale) - n * scale) > 1e-6) fail(`${label} can have at most ${places} decimal places.`);
  return Math.round(n * scale) / scale;
}

/** A non-negative integer amount in minor units. */
export function minor(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) fail(`${label} must be a whole, non-negative amount.`);
  if (value > MAX_MINOR) fail(`${label} is too large.`);
  return value;
}

export function color(value: unknown, fallback: string): string {
  if (value == null || value === '') return fallback;
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) fail('Colour must be a hex colour like #6366f1.');
  return value.toLowerCase();
}

export function bool(value: unknown): boolean {
  return value === true || value === 1;
}
