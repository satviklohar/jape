// Typed calls to the main-process password handlers (src/passwords/passwords-ipc.ts).

import { invoke } from '../bridge';
import type { CheckupLogin, CheckupSummary, ChromeProfiles, ImportChoice, ImportResult, LeakCheckResult, LoginSummary, VaultState } from '../../passwords/types';

/** Electron wraps handler errors as "Error invoking remote method 'pw:x': Error: <message>". */
export function errorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? 'Something went wrong.');
  return raw.replace(/^Error invoking remote method '[^']+':\s*/, '').replace(/^Error:\s*/, '');
}

async function call<T>(channel: string, ...args: unknown[]): Promise<T> {
  try {
    return await invoke<T>(channel, ...args);
  } catch (err) {
    throw new Error(errorMessage(err));
  }
}

export interface LoginInput {
  origin: string;
  username: string;
  password: string;
}

export const pw = {
  state: () => call<VaultState>('pw:state'),
  reveal: (id: string) => call<string>('pw:reveal', id),
  copyPassword: (id: string) => call<{ clearsInSeconds: number }>('pw:copyPassword', id),
  add: (input: LoginInput) => call<LoginSummary>('pw:add', input),
  update: (id: string, patch: Partial<LoginInput>) => call<LoginSummary>('pw:update', id, patch),
  remove: (id: string) => call<void>('pw:remove', id),
  removeNever: (origin: string) => call<void>('pw:removeNever', origin),
  fillOnPage: (id: string) => call<{ ok: boolean }>('pw:fillOnPage', id),

  offerSave: (id: string, username: string) => call<LoginSummary>('pw:offerSave', id, username),
  offerNever: (id: string) => call<boolean>('pw:offerNever', id),
  offerDismiss: (id: string) => call<boolean>('pw:offerDismiss', id),

  checkup: () => call<CheckupSummary>('pw:checkup'),
  checkupDetails: () => call<CheckupLogin[]>('pw:checkupDetails'),
  checkLeaks: () => call<LeakCheckResult>('pw:checkLeaks'),

  chromeProfiles: () => call<ChromeProfiles>('pw:chromeProfiles'),
  importChrome: (choice: ImportChoice) => call<ImportResult>('pw:importChrome', choice),
};

export function hostOf(origin: string): string {
  try {
    return new URL(origin).host;
  } catch {
    return origin;
  }
}

export const isInsecure = (origin: string) => {
  try {
    const u = new URL(origin);
    return u.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) && !u.hostname.endsWith('.localhost');
  } catch {
    return false;
  }
};

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
export function timeAgo(ms: number | null, now = Date.now()): string {
  if (!ms) return 'Never';
  const s = Math.round((ms - now) / 1000);
  const abs = Math.abs(s);
  if (abs < 60) return 'Just now';
  if (abs < 3600) return relative.format(Math.round(s / 60), 'minute');
  if (abs < 86400) return relative.format(Math.round(s / 3600), 'hour');
  if (abs < 86400 * 30) return relative.format(Math.round(s / 86400), 'day');
  return new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

/** A strong random password (no look-alike characters), made in the UI with the Web Crypto API. */
export function generatePassword(length = 20): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789-_!@#$%*';
  const out: string[] = [];
  const buf = new Uint8Array(1);
  while (out.length < length) {
    crypto.getRandomValues(buf);
    // Rejection sampling keeps every character equally likely.
    if (buf[0] < 256 - (256 % chars.length)) out.push(chars[buf[0] % chars.length]);
  }
  return out.join('');
}
