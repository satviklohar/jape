// Persistence for the Developer workspace (kv keys dev.*). Collections, environments and history
// can hold secrets (tokens, passwords, API keys), so each of those values is sealed: encrypted
// with the injected cipher (Electron safeStorage in the app) and stored as base64 ciphertext,
// or stored as plain JSON when the OS has no secure storage. Local sites are not secret.
// Encryption is asynchronous, so all writes run in one queue (an older save can't land last).

import { createSerialQueue } from '../core/serial';
import type { KeyValueStore } from '../database/kv';
import type { Cipher } from '../security/secrets';
import {
  LIMITS,
  sanitizeCollections,
  sanitizeEnvironments,
  sanitizeHistory,
  sanitizeHistoryEntry,
  sanitizeSites,
  type Collection,
  type DevState,
  type EnvironmentState,
  type HistoryEntry,
  type LocalSite,
} from './model';

export type { Cipher } from '../security/secrets';

export const KEYS = {
  collections: 'dev.collections',
  environments: 'dev.environments',
  history: 'dev.history',
  sites: 'dev.localSites',
} as const;

type Sealed = { v: 1; enc: 'safeStorage'; data: string } | { v: 1; enc: 'plain'; data: unknown };

export async function seal(value: unknown, cipher: Cipher): Promise<Sealed> {
  if (await cipher.available()) {
    try {
      return { v: 1, enc: 'safeStorage', data: await cipher.encrypt(JSON.stringify(value)) };
    } catch {
      // fall through to plain storage; the UI already shows whether encryption is available
    }
  }
  return { v: 1, enc: 'plain', data: value };
}

/**
 * Opens a sealed value. Anything that isn't a sealed wrapper is treated as old plain data.
 * `reEncrypt` is set when the Keychain key was rotated and the value should be sealed again.
 */
export async function unseal(stored: unknown, cipher: Cipher): Promise<{ ok: true; value: unknown; reEncrypt?: true } | { ok: false; error: string }> {
  const s = stored as Partial<Sealed> | null;
  if (!s || typeof s !== 'object' || Array.isArray(s) || s.v !== 1) return { ok: true, value: stored };
  if (s.enc === 'plain') return { ok: true, value: s.data };
  if (s.enc !== 'safeStorage' || typeof s.data !== 'string') return { ok: false, error: 'unknown format' };
  if (!(await cipher.available())) return { ok: false, error: 'secure storage is not available right now' };
  try {
    const opened = await cipher.decrypt(s.data);
    const value: unknown = JSON.parse(opened.text);
    return opened.reEncrypt ? { ok: true, value, reEncrypt: true } : { ok: true, value };
  } catch {
    return { ok: false, error: "it couldn't be decrypted" };
  }
}

export function createDeveloperStore(kv: KeyValueStore, cipher: Cipher) {
  const warnings: string[] = [];
  const serial = createSerialQueue();

  // Reads a sealed key. If it can't be opened, the raw value is backed up once under
  // "<key>.unreadable" so that saving new data doesn't destroy it.
  async function readSealed<T>(key: string, label: string, sanitize: (v: unknown) => T, empty: unknown): Promise<T> {
    const raw = kv.get<unknown>(key, null);
    if (raw === null) return sanitize(empty);
    const opened = await unseal(raw, cipher);
    if (opened.ok) {
      if (opened.reEncrypt) void serial(() => reEncrypt(key, raw, opened.value)).catch(() => {});
      return sanitize(opened.value);
    }
    if (kv.get(`${key}.unreadable`, null) === null) kv.set(`${key}.unreadable`, raw);
    const note = `Your saved ${label} couldn't be loaded because ${opened.error}. A backup was kept; new changes are saved separately.`;
    if (!warnings.includes(note)) warnings.push(note);
    return sanitize(empty);
  }
  const writeSealed = async (key: string, value: unknown) => kv.set(key, await seal(value, cipher));

  /** Seals a value again with the current Keychain key, unless it was rewritten meanwhile (never as plain text). */
  async function reEncrypt(key: string, was: unknown, value: unknown): Promise<void> {
    if (JSON.stringify(kv.get<unknown>(key, null)) !== JSON.stringify(was)) return;
    kv.set(key, { v: 1, enc: 'safeStorage', data: await cipher.encrypt(JSON.stringify(value)) });
  }

  const collections = () => readSealed(KEYS.collections, 'collections', sanitizeCollections, []);
  const environments = () => readSealed(KEYS.environments, 'environments', sanitizeEnvironments, {});
  const history = () => readSealed(KEYS.history, 'history', sanitizeHistory, []);
  const sites = () => sanitizeSites(kv.get(KEYS.sites, []));

  return {
    async state(): Promise<DevState> {
      const state = { collections: await collections(), environments: await environments(), history: await history(), sites: sites() };
      return { ...state, encryption: await cipher.available(), warnings: [...warnings] };
    },
    async saveCollections(input: unknown): Promise<Collection[]> {
      const clean = sanitizeCollections(input);
      await serial(() => writeSealed(KEYS.collections, clean));
      return clean;
    },
    async saveEnvironments(input: unknown): Promise<EnvironmentState> {
      const clean = sanitizeEnvironments(input);
      await serial(() => writeSealed(KEYS.environments, clean));
      return clean;
    },
    /** Adds a sent request to the front of the history (newest first, at most 50). */
    addHistory(input: unknown): Promise<HistoryEntry[]> {
      return serial(async () => {
        const current = await history();
        const entry = sanitizeHistoryEntry(input, new Set(current.map((h) => h.id)));
        if (!entry) return current;
        const next = [entry, ...current].slice(0, LIMITS.history);
        await writeSealed(KEYS.history, next);
        return next;
      });
    },
    async clearHistory(): Promise<HistoryEntry[]> {
      await serial(() => writeSealed(KEYS.history, []));
      return [];
    },
    saveSites(input: unknown): LocalSite[] {
      const clean = sanitizeSites(input);
      kv.set(KEYS.sites, clean);
      return clean;
    },
  };
}
export type DeveloperStore = ReturnType<typeof createDeveloperStore>;
