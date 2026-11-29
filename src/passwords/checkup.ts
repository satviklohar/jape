// Password Checkup (main process only): finds weak, reused and leaked saved passwords.
//
// Weak and reused are worked out locally from the vault. Leaks are checked with Have I Been Pwned's
// k-anonymity "range" API, and only when the user asks: for each password, the SHA-1 hash is
// computed here and only its first 5 hex characters are sent. HIBP answers with every leaked hash
// suffix sharing that prefix (padded with fake entries so the answer's size gives nothing away), and
// the match is made here. The password, and its full hash, never leave this computer.
//
// The last leak-check result is kept encrypted with the vault's cipher (it's about your passwords,
// so it gets the same protection). Each entry carries a fingerprint of the password it was computed
// for, so changing a password drops its old result.

import crypto from 'node:crypto';
import { parse } from 'tldts-experimental';
import type { KeyValueStore } from '../database/kv';
import { registrableDomain } from '../security/third-party';
import { COMMON_PASSWORDS } from './common-passwords';
import type { CheckupIssue, CheckupLogin, CheckupSummary, LeakCheckProgress, LeakCheckResult, WeakReason } from './types';
import { VaultError, type Cipher, type SavedLogin } from './vault';

export const HIBP_RANGE_URL = 'https://api.pwnedpasswords.com/range/';
export const CHECKUP_KEY = 'pw.checkup';
const MIN_LENGTH = 8;
const PARALLEL_REQUESTS = 4;
const REQUEST_TIMEOUT_MS = 15_000;

// ---------- weak passwords ----------

// Runs of keys people type as "patterns": alphabet, digits, keyboard rows and columns.
const SEQUENCES = ['abcdefghijklmnopqrstuvwxyz', '01234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm', '1qaz2wsx3edc4rfv5tgb6yhn', 'qazwsxedcrfvtgbyhnujmikolp', '1q2w3e4r5t6y7u8i9o0p'];
const SEQUENCE_TEXT = [...SEQUENCES, ...SEQUENCES.map((s) => [...s].reverse().join(''))];

/** Same character over and over, a short chunk repeated, or a straight run of keys. */
export function isSimplePattern(password: string): boolean {
  const p = password.toLowerCase();
  if (/^(.)\1+$/u.test(p)) return true;
  if (/^(.{1,4})\1+$/u.test(p)) return true;
  return p.length >= 4 && SEQUENCE_TEXT.some((s) => s.includes(p));
}

/** "accounts.google.co.uk" → "google"; null for IP addresses and hosts too short to matter. */
export function siteName(origin: string): string | null {
  let host: string;
  try {
    host = new URL(origin).hostname;
  } catch {
    return null;
  }
  const info = parse(host, { extractHostname: false });
  if (info.isIp) return null;
  const name = (info.domainWithoutSuffix ?? host).toLowerCase();
  return name.length >= 3 ? name : null;
}

/** Why a password is weak, or null if none of the checks apply. */
export function weakReason(password: string, login: { origin: string; username: string }): WeakReason | null {
  const lower = password.toLowerCase();
  if ([...password].length < MIN_LENGTH) return 'short';
  // "Password123!" is still "password".
  const base = lower.replace(/[\d\W_]+$/u, '');
  if (COMMON_PASSWORDS.has(lower) || (base.length >= 4 && COMMON_PASSWORDS.has(base))) return 'common';
  if (/^\d+$/.test(password)) return 'digits';
  if (isSimplePattern(password) || (base.length >= 4 && base !== lower && isSimplePattern(base))) return 'pattern';
  const site = siteName(login.origin);
  if (site && lower.includes(site)) return 'site';
  const user = login.username.toLowerCase();
  const local = user.split('@')[0];
  if ((user.length >= 4 && lower.includes(user)) || (local.length >= 4 && lower.includes(local))) return 'username';
  return null;
}

// ---------- reused passwords ----------

const siteOfOrigin = (origin: string): string => {
  try {
    return registrableDomain(new URL(origin).hostname) ?? origin;
  } catch {
    return origin;
  }
};

/** For every login whose password is also used on another site: how many sites use it. */
export function reusedSites(logins: Pick<SavedLogin, 'id' | 'origin' | 'password'>[]): Map<string, number> {
  const byPassword = new Map<string, { ids: string[]; sites: Set<string> }>();
  for (const l of logins) {
    const group = byPassword.get(l.password) ?? { ids: [], sites: new Set<string>() };
    group.ids.push(l.id);
    group.sites.add(siteOfOrigin(l.origin));
    byPassword.set(l.password, group);
  }
  const out = new Map<string, number>();
  for (const { ids, sites } of byPassword.values()) if (sites.size >= 2) for (const id of ids) out.set(id, sites.size);
  return out;
}

// ---------- Have I Been Pwned ----------

export const sha1Hex = (password: string): string => crypto.createHash('sha1').update(password, 'utf8').digest('hex').toUpperCase();

/**
 * Parses a range answer ("SUFFIX:COUNT" lines) into suffix → count. Entries with a count of 0 are
 * the padding HIBP adds when asked (Add-Padding: true) and are dropped.
 */
export function parseRangeResponse(body: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const line of body.split(/\r?\n/)) {
    const m = /^([0-9A-Fa-f]{35}):(\d+)\s*$/.exec(line.trim());
    if (!m) continue;
    const count = Number(m[2]);
    if (count > 0) out.set(m[1].toUpperCase(), count);
  }
  return out;
}

/** True when the body looks like a real range answer (and not, say, a Wi-Fi login page). */
const looksLikeRange = (body: string) => /^[0-9A-Fa-f]{35}:\d+\s*$/m.test(body);

export type RangeFetch = (url: string, init: { headers: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

class RangeError_ extends Error {
  constructor(readonly kind: 'offline' | 'limited' | 'server' | 'bad', message: string) {
    super(message);
  }
}

async function fetchRange(fetchFn: RangeFetch, prefix: string): Promise<Map<string, number>> {
  let res: Awaited<ReturnType<RangeFetch>>;
  try {
    res = await fetchFn(HIBP_RANGE_URL + prefix, { headers: { 'Add-Padding': 'true' }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (err) {
    throw new RangeError_('offline', (err as Error)?.message ?? 'network error');
  }
  if (res.status === 429) throw new RangeError_('limited', 'rate limited');
  if (!res.ok) throw new RangeError_('server', `HTTP ${res.status}`);
  const body = await res.text();
  if (!looksLikeRange(body)) throw new RangeError_('bad', 'unexpected answer');
  return parseRangeResponse(body);
}

const FAILURE_MESSAGES: Record<RangeError_['kind'], string> = {
  offline: "Couldn't reach Have I Been Pwned. Check your internet connection and try again.",
  limited: 'Have I Been Pwned is limiting requests right now. Wait a minute and try again.',
  server: "Have I Been Pwned didn't answer properly. Try again later.",
  bad: "Have I Been Pwned's answer couldn't be read (a network login page may be in the way). Try again later.",
};

// ---------- the checkup ----------

interface CacheData {
  checkedAt: number;
  /** login id → fingerprint of the password that was checked, and how often it was seen leaked. */
  entries: Record<string, { fp: string; count: number }>;
}

/** Identifies a password without revealing it (and only ever stored encrypted). */
const fingerprint = (password: string) => crypto.createHash('sha256').update(`jape-checkup\n${password}`, 'utf8').digest('base64url').slice(0, 22);

export function createCheckup(deps: {
  logins: () => Promise<SavedLogin[]>;
  kv: KeyValueStore;
  cipher: Cipher;
  fetch: RangeFetch;
  now?: () => number;
}) {
  const now = deps.now ?? Date.now;
  let cache: CacheData | null | undefined; // undefined: not read yet
  let version = 0; // bumped whenever the result changes, so a slower read or write can't overwrite a newer one
  let running: Promise<LeakCheckResult> | null = null;

  async function loadCache(): Promise<CacheData | null> {
    if (cache !== undefined) return cache;
    const seen = version;
    const raw = deps.kv.get<{ v?: unknown; data?: unknown } | null>(CHECKUP_KEY, null);
    if (!raw || raw.v !== 1 || typeof raw.data !== 'string' || !(await deps.cipher.available())) return null; // retry later if locked
    let parsed: CacheData | null = null;
    let reEncrypt = false;
    try {
      const opened = await deps.cipher.decrypt(raw.data);
      parsed = JSON.parse(opened.text) as CacheData;
      if (typeof parsed?.checkedAt !== 'number' || !parsed.entries || typeof parsed.entries !== 'object') throw new Error('bad');
      reEncrypt = opened.reEncrypt;
    } catch {
      parsed = null;
    }
    if (version !== seen) return cache ?? null; // a newer result arrived meanwhile
    cache = parsed;
    if (parsed && reEncrypt) void saveCache(parsed);
    return parsed;
  }

  async function saveCache(data: CacheData): Promise<void> {
    cache = data;
    const mine = ++version;
    try {
      if (!(await deps.cipher.available())) return;
      const sealed = await deps.cipher.encrypt(JSON.stringify(data));
      if (mine === version) deps.kv.set(CHECKUP_KEY, { v: 1, data: sealed });
    } catch {
      // keep the in-memory result; it's re-checked next time anyway
    }
  }

  /** The cached leak count for a login, or undefined when it wasn't checked with its current password. */
  function leakCount(login: SavedLogin, data: CacheData | null): number | undefined {
    const entry = data?.entries[login.id];
    return entry && entry.fp === fingerprint(login.password) ? entry.count : undefined;
  }

  async function analyse(): Promise<{ logins: CheckupLogin[]; summary: CheckupSummary }> {
    const all = await deps.logins();
    const reused = reusedSites(all);
    const data = await loadCache();
    const out: CheckupLogin[] = [];
    let weak = 0,
      breached = 0,
      unchecked = 0;
    for (const l of all) {
      const issues: CheckupIssue[] = [];
      const item: CheckupLogin = { id: l.id, origin: l.origin, username: l.username, issues };
      const count = leakCount(l, data);
      if (count === undefined) unchecked++;
      else if (count > 0) {
        issues.push('breached');
        item.breachCount = count;
        breached++;
      }
      const sites = reused.get(l.id);
      if (sites) {
        issues.push('reused');
        item.reusedOn = sites;
      }
      const reason = weakReason(l.password, l);
      if (reason) {
        issues.push('weak');
        item.weakReason = reason;
        weak++;
      }
      if (issues.length) out.push(item);
    }
    out.sort((a, b) => a.origin.localeCompare(b.origin) || a.username.localeCompare(b.username));
    return {
      logins: out,
      summary: {
        total: all.length,
        weak,
        reused: reused.size,
        breached: data ? breached : null,
        checkedAt: data?.checkedAt ?? null,
        unchecked: data ? unchecked : all.length,
      },
    };
  }

  async function runLeakCheck(onProgress?: (p: LeakCheckProgress) => void): Promise<LeakCheckResult> {
    const all = await deps.logins();
    if (!all.length) throw new VaultError('There are no saved passwords to check.');
    if (!(await deps.cipher.available())) throw new VaultError("Your passwords are locked because the macOS Keychain isn't available right now.");

    // One request per distinct 5-character prefix, however many logins share it.
    const hashes = new Map<string, string>(); // login id → full SHA-1
    const prefixes = new Set<string>();
    for (const l of all) {
      const h = sha1Hex(l.password);
      hashes.set(l.id, h);
      prefixes.add(h.slice(0, 5));
    }
    const queue = [...prefixes];
    const answers = new Map<string, Map<string, number>>();
    const failures: RangeError_[] = [];
    let done = 0;
    onProgress?.({ done, total: queue.length });
    const worker = async () => {
      for (let prefix = queue.shift(); prefix !== undefined; prefix = queue.shift()) {
        try {
          answers.set(prefix, await fetchRange(deps.fetch, prefix));
        } catch (err) {
          failures.push(err instanceof RangeError_ ? err : new RangeError_('bad', String(err)));
        }
        onProgress?.({ done: ++done, total: prefixes.size });
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARALLEL_REQUESTS, prefixes.size) }, worker));

    if (answers.size === 0) throw new VaultError(FAILURE_MESSAGES[failures[0]?.kind ?? 'offline']);

    // Start from the previous result so logins whose request failed keep what was known.
    const previous = await loadCache();
    const entries: CacheData['entries'] = {};
    const result: LeakCheckResult = { checked: 0, breached: 0, failed: 0 };
    for (const l of all) {
      const h = hashes.get(l.id)!;
      const answer = answers.get(h.slice(0, 5));
      if (answer) {
        const count = answer.get(h.slice(5)) ?? 0;
        entries[l.id] = { fp: fingerprint(l.password), count };
        result.checked++;
        if (count > 0) result.breached++;
      } else {
        result.failed++;
        const old = previous?.entries[l.id];
        if (old) entries[l.id] = old;
      }
    }
    await saveCache({ checkedAt: now(), entries });
    return result;
  }

  return {
    summary: async (): Promise<CheckupSummary> => (await analyse()).summary,
    details: async (): Promise<CheckupLogin[]> => (await analyse()).logins,
    /** Runs the HIBP leak check; a second call while one runs joins it. */
    checkLeaks(onProgress?: (p: LeakCheckProgress) => void): Promise<LeakCheckResult> {
      running ??= runLeakCheck(onProgress).finally(() => (running = null));
      return running;
    },
    /** Forgets the leak-check result (e.g. when the vault can't be read any more). */
    forget(): void {
      cache = null;
      version++;
      deps.kv.delete(CHECKUP_KEY);
    },
  };
}
export type Checkup = ReturnType<typeof createCheckup>;
