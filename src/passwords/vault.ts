// The password vault (main process only). Saved logins and the "never save for this site" list are
// kept together under one kv key, encrypted as a whole with the injected cipher (Electron
// safeStorage, i.e. a key held in the macOS Keychain). There is no plain-text fallback: when secure
// storage isn't available, nothing is saved and the UI says so.
//
// The decrypted vault is cached in memory after the first read, so the Keychain is asked once.
// Encryption is asynchronous, so every change (read, modify, encrypt, write) runs in one queue:
// overlapping saves can't overwrite each other.

import crypto from 'node:crypto';
import { createSerialQueue } from '../core/serial';
import type { KeyValueStore } from '../database/kv';
import type { Cipher } from '../security/secrets';
import { normalizeOrigin } from './origin';
import type { LoginSummary, NeverEntry, VaultState } from './types';

export type { Cipher } from '../security/secrets';

export interface SavedLogin extends LoginSummary {
  password: string;
}

interface VaultData {
  logins: SavedLogin[];
  never: NeverEntry[];
}

/** A problem the user should read (bad input, no encryption); other errors are internal. */
export class VaultError extends Error {}

export const VAULT_KEY = 'pw.vault';
export const BACKUP_KEY = 'pw.vault.unreadable';
export const LIMITS = { logins: 10000, never: 2000, username: 512, password: 1024 } as const;
export const NO_ENCRYPTION =
  "Passwords can't be saved because secure storage (the macOS Keychain) isn't available to Jape right now.";

const ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const newId = () => crypto.randomBytes(12).toString('base64url');
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

export function checkUsername(v: unknown): string {
  if (v == null) return '';
  if (typeof v !== 'string') throw new VaultError('The username must be text.');
  if (v.length > LIMITS.username) throw new VaultError(`The username is too long (at most ${LIMITS.username} characters).`);
  if (/[\u0000-\u001f\u007f]/.test(v)) throw new VaultError("The username can't contain line breaks or control characters.");
  return v;
}

export function checkPassword(v: unknown): string {
  if (typeof v !== 'string' || v.length === 0) throw new VaultError('Enter a password.');
  if (v.length > LIMITS.password) throw new VaultError(`The password is too long (at most ${LIMITS.password} characters).`);
  if (/[\u0000\r\n]/.test(v)) throw new VaultError("The password can't contain line breaks.");
  return v;
}

export function checkOrigin(v: unknown): string {
  const origin = normalizeOrigin(v);
  if (!origin) throw new VaultError('Enter a website address, like example.com or https://example.com.');
  return origin;
}

const key = (origin: string, username: string) => `${origin}\n${username}`;

/** Cleans whatever was stored (or decrypted): drops malformed rows, duplicate ids and logins. */
export function sanitizeVault(raw: unknown): VaultData {
  const data = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const logins: SavedLogin[] = [];
  const ids = new Set<string>();
  const pairs = new Set<string>();
  for (const item of Array.isArray(data.logins) ? data.logins : []) {
    if (logins.length >= LIMITS.logins) break;
    const l = (item ?? {}) as Record<string, unknown>;
    try {
      const origin = normalizeOrigin(l.origin);
      if (!origin || origin !== l.origin) continue;
      const username = checkUsername(l.username);
      const password = checkPassword(l.password);
      const id = typeof l.id === 'string' && ID_RE.test(l.id) && !ids.has(l.id) ? l.id : newId();
      if (pairs.has(key(origin, username))) continue;
      const createdAt = isNum(l.createdAt) ? l.createdAt : 0;
      logins.push({
        id,
        origin,
        username,
        password,
        createdAt,
        updatedAt: isNum(l.updatedAt) ? l.updatedAt : createdAt,
        lastUsedAt: isNum(l.lastUsedAt) ? l.lastUsedAt : null,
        timesUsed: isNum(l.timesUsed) ? Math.floor(l.timesUsed) : 0,
      });
      ids.add(id);
      pairs.add(key(origin, username));
    } catch {
      // invalid row: skip
    }
  }
  const never: NeverEntry[] = [];
  const seen = new Set<string>();
  for (const item of Array.isArray(data.never) ? data.never : []) {
    if (never.length >= LIMITS.never) break;
    const n = (item ?? {}) as Record<string, unknown>;
    const origin = normalizeOrigin(n.origin);
    if (!origin || origin !== n.origin || seen.has(origin)) continue;
    seen.add(origin);
    never.push({ origin, addedAt: isNum(n.addedAt) ? n.addedAt : 0 });
  }
  return { logins, never };
}

const summary = ({ password: _password, ...rest }: SavedLogin): LoginSummary => rest;
const recency = (l: SavedLogin) => Math.max(l.lastUsedAt ?? 0, l.updatedAt);

export type Classification = { kind: 'never' } | { kind: 'same'; id: string } | { kind: 'update'; id: string } | { kind: 'new' };

export interface ImportedLogin {
  origin: unknown;
  username: unknown;
  password: unknown;
  createdAt?: number | null;
  lastUsedAt?: number | null;
  timesUsed?: number | null;
}

export function createVault(kv: KeyValueStore, cipher: Cipher, opts: { now?: () => number } = {}) {
  const now = opts.now ?? Date.now;
  const warnings: string[] = [];
  let cache: VaultData | null = null;
  let reading: Promise<VaultData> | null = null;
  const serial = createSerialQueue();
  const warn = (note: string) => warnings.includes(note) || warnings.push(note);

  function load(): Promise<VaultData> {
    if (cache) return Promise.resolve(cache);
    if (!reading) {
      const r = read();
      reading = r;
      void r.finally(() => {
        if (reading === r) reading = null;
      });
    }
    return reading;
  }

  async function read(): Promise<VaultData> {
    const raw = kv.get<unknown>(VAULT_KEY, null);
    if (raw === null) return (cache = { logins: [], never: [] });
    const s = raw as { v?: unknown; enc?: unknown; data?: unknown };
    const wellFormed = s && typeof s === 'object' && s.v === 1 && s.enc === 'safeStorage' && typeof s.data === 'string';
    // Locked (no Keychain right now): show nothing, keep the stored data untouched, retry next time.
    if (wellFormed && !(await cipher.available())) return { logins: [], never: [] };
    try {
      if (!wellFormed) throw new Error('unknown format');
      const opened = await cipher.decrypt(s.data as string);
      const data = sanitizeVault(JSON.parse(opened.text));
      // The Keychain key was rotated or upgraded: store the vault again with the current one.
      if (opened.reEncrypt) void serial(() => reEncrypt(s.data as string)).catch(() => {});
      return (cache = data);
    } catch {
      // Keep the unreadable data once so that saving new passwords doesn't destroy it.
      if (kv.get(BACKUP_KEY, null) === null) kv.set(BACKUP_KEY, raw);
      warn("Your saved passwords couldn't be decrypted (the Keychain key may have changed). A backup of the old data was kept; new passwords are saved separately.");
      return (cache = { logins: [], never: [] });
    }
  }

  async function save(data: VaultData): Promise<void> {
    if (!(await cipher.available())) throw new VaultError(NO_ENCRYPTION);
    let sealed: string;
    try {
      sealed = await cipher.encrypt(JSON.stringify(data));
    } catch {
      throw new VaultError(NO_ENCRYPTION);
    }
    kv.set(VAULT_KEY, { v: 1, enc: 'safeStorage', data: sealed });
    cache = data;
  }

  /** Re-encrypts the stored vault, unless it was saved again (with the current key) meanwhile. */
  async function reEncrypt(decrypted: string): Promise<void> {
    const stored = kv.get<{ data?: unknown } | null>(VAULT_KEY, null);
    if (cache && stored?.data === decrypted) await save(cache);
  }

  /** Copies the vault, applies a change and saves it; the cache only changes if saving worked. */
  function change<T>(fn: (data: VaultData) => T): Promise<T> {
    return serial(async () => {
      const current = await load();
      const data: VaultData = { logins: current.logins.map((l) => ({ ...l })), never: current.never.map((n) => ({ ...n })) };
      const result = fn(data);
      await save(data);
      return result;
    });
  }

  const mustFind = (data: VaultData, id: unknown) => {
    const login = typeof id === 'string' ? data.logins.find((l) => l.id === id) : undefined;
    if (!login) throw new VaultError('That password no longer exists.');
    return login;
  };
  const findPair = (data: VaultData, origin: string, username: string) => data.logins.find((l) => l.origin === origin && l.username === username);

  return {
    async state(): Promise<VaultState> {
      const data = await load();
      const encryption = await cipher.available();
      const notes = [...warnings];
      if (!encryption && kv.get(VAULT_KEY, null) !== null) notes.unshift("Your saved passwords are locked because the macOS Keychain isn't available right now.");
      const logins = data.logins.map(summary).sort((a, b) => a.origin.localeCompare(b.origin) || a.username.localeCompare(b.username));
      const never = [...data.never].sort((a, b) => a.origin.localeCompare(b.origin));
      return { encryption, logins, never, warnings: notes };
    },

    available: (): Promise<boolean> => cipher.available(),

    /** The one place a password leaves the vault for the UI: an explicit reveal or copy. */
    async reveal(id: unknown): Promise<string> {
      return mustFind(await load(), id).password;
    },

    async add(input: unknown): Promise<LoginSummary> {
      const i = (input ?? {}) as Record<string, unknown>;
      const origin = checkOrigin(i.origin);
      const username = checkUsername(i.username);
      const password = checkPassword(i.password);
      return change((data) => {
        if (findPair(data, origin, username)) throw new VaultError('A password for this username on this site is already saved. Edit it instead.');
        if (data.logins.length >= LIMITS.logins) throw new VaultError('The password list is full.');
        const t = now();
        const login: SavedLogin = { id: newId(), origin, username, password, createdAt: t, updatedAt: t, lastUsedAt: null, timesUsed: 0 };
        data.logins.push(login);
        return summary(login);
      });
    },

    /** Changes origin, username and/or password. An empty or missing password keeps the old one. */
    async update(id: unknown, patch: unknown): Promise<LoginSummary> {
      const p = (patch ?? {}) as Record<string, unknown>;
      return change((data) => {
        const login = mustFind(data, id);
        const origin = p.origin === undefined ? login.origin : checkOrigin(p.origin);
        const username = p.username === undefined ? login.username : checkUsername(p.username);
        const password = p.password === undefined || p.password === '' ? login.password : checkPassword(p.password);
        const other = findPair(data, origin, username);
        if (other && other.id !== login.id) throw new VaultError('Another saved password already uses this username on this site.');
        const changed = origin !== login.origin || username !== login.username || password !== login.password;
        Object.assign(login, { origin, username, password, updatedAt: changed ? now() : login.updatedAt });
        return summary(login);
      });
    },

    async remove(id: unknown): Promise<void> {
      await change((data) => {
        const login = mustFind(data, id);
        data.logins = data.logins.filter((l) => l !== login);
      });
    },

    /** Logins for exactly this origin, the most recently used first (main process only). */
    async forOrigin(origin: string): Promise<SavedLogin[]> {
      return (await load())
        .logins.filter((l) => l.origin === origin)
        .sort((a, b) => recency(b) - recency(a));
    },

    /** Every saved login with its password, for Password Checkup (main process only). */
    async all(): Promise<SavedLogin[]> {
      return (await load()).logins.map((l) => ({ ...l }));
    },

    async get(id: unknown): Promise<SavedLogin | null> {
      return (await load()).logins.find((l) => l.id === id) ?? null;
    },

    /** What to do with credentials a page just submitted. */
    async classify(origin: string, username: string, password: string): Promise<Classification> {
      const data = await load();
      if (data.never.some((n) => n.origin === origin)) return { kind: 'never' };
      const existing = findPair(data, origin, username);
      if (!existing) return { kind: 'new' };
      return existing.password === password ? { kind: 'same', id: existing.id } : { kind: 'update', id: existing.id };
    },

    /** Saves credentials accepted from a "Save password?" prompt (adds, or replaces the password). */
    async upsert(originIn: string, usernameIn: unknown, passwordIn: unknown): Promise<LoginSummary> {
      const origin = checkOrigin(originIn);
      const username = checkUsername(usernameIn);
      const password = checkPassword(passwordIn);
      return change((data) => {
        const t = now();
        const existing = findPair(data, origin, username);
        if (existing) {
          Object.assign(existing, { password, updatedAt: t, lastUsedAt: t, timesUsed: existing.timesUsed + 1 });
          return summary(existing);
        }
        if (data.logins.length >= LIMITS.logins) throw new VaultError('The password list is full.');
        const login: SavedLogin = { id: newId(), origin, username, password, createdAt: t, updatedAt: t, lastUsedAt: t, timesUsed: 1 };
        data.logins.push(login);
        return summary(login);
      });
    },

    async markUsed(id: string): Promise<void> {
      await change((data) => {
        const login = mustFind(data, id);
        login.lastUsedAt = now();
        login.timesUsed += 1;
      });
    },

    async addNever(originIn: unknown): Promise<void> {
      const origin = checkOrigin(originIn);
      await change((data) => {
        if (data.never.some((n) => n.origin === origin)) return;
        if (data.never.length >= LIMITS.never) data.never.shift();
        data.never.push({ origin, addedAt: now() });
      });
    },

    async removeNever(originIn: unknown): Promise<void> {
      const origin = normalizeOrigin(originIn);
      await change((data) => {
        data.never = data.never.filter((n) => n.origin !== origin);
      });
    },

    /**
     * Adds many logins in one save (Chrome import). A login that's already saved with the same
     * password is skipped; with a different password, the imported one replaces it.
     */
    async importLogins(items: ImportedLogin[], neverOrigins: unknown[] = []): Promise<{ imported: number; updated: number; skipped: number; neverSites: number }> {
      const counts = { imported: 0, updated: 0, skipped: 0, neverSites: 0 };
      await change((data) => {
        const t = now();
        for (const item of items) {
          let origin: string, username: string, password: string;
          try {
            origin = checkOrigin(item.origin);
            username = checkUsername(item.username);
            password = checkPassword(item.password);
          } catch {
            counts.skipped++;
            continue;
          }
          const existing = findPair(data, origin, username);
          if (existing) {
            if (existing.password === password) counts.skipped++;
            else {
              Object.assign(existing, { password, updatedAt: t });
              counts.updated++;
            }
            continue;
          }
          if (data.logins.length >= LIMITS.logins) {
            counts.skipped++;
            continue;
          }
          const createdAt = isNum(item.createdAt) ? item.createdAt : t;
          data.logins.push({
            id: newId(),
            origin,
            username,
            password,
            createdAt,
            updatedAt: createdAt,
            lastUsedAt: isNum(item.lastUsedAt) ? item.lastUsedAt : null,
            timesUsed: isNum(item.timesUsed) ? Math.floor(item.timesUsed) : 0,
          });
          counts.imported++;
        }
        for (const raw of neverOrigins) {
          const origin = normalizeOrigin(raw);
          if (!origin || data.never.some((n) => n.origin === origin) || data.never.length >= LIMITS.never) continue;
          data.never.push({ origin, addedAt: t });
          counts.neverSites++;
        }
      });
      return counts;
    },
  };
}
export type Vault = ReturnType<typeof createVault>;
