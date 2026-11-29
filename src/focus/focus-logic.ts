// Pure logic for Focus sessions: which hosts are blocked, session time maths and today's stats.
// No Electron imports, so it can be unit-tested (tests/focus.test.ts).

export const DEFAULT_BLOCKLIST = [
  'youtube.com',
  'x.com',
  'twitter.com',
  'instagram.com',
  'facebook.com',
  'reddit.com',
  'tiktok.com',
  'netflix.com',
  'twitch.tv',
];

export const MIN_MINUTES = 5;
export const MAX_MINUTES = 240;
/** "+5 min" can grow a session, but never past this many minutes left. */
export const MAX_REMAINING_MINUTES = 480;
export const EXTEND_MINUTES = 5;
export const MAX_BLOCKLIST = 200;
const MINUTE = 60_000;

/** Pages that are never blocked: Google sign-in (it hops through accounts.youtube.com too). */
const NEVER_BLOCK = ['accounts.google.com', 'accounts.youtube.com'];

/**
 * Turns what someone typed ("https://www.YouTube.com:443/watch", "m.reddit.com.") into the host
 * we store and match ("youtube.com", "m.reddit.com"), or null when it isn't a site.
 */
export function normalizeHost(input: unknown): string | null {
  let value = String(input ?? '').trim().toLowerCase();
  if (!value || value.length > 300) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//.test(value)) value = `http://${value}`;
  let host: string;
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    host = url.hostname;
  } catch {
    return null;
  }
  host = host.replace(/\.+$/, '');
  if (host.startsWith('www.')) host = host.slice(4);
  // Domain names only (letters, digits, hyphens; at least one dot) — no IPs in brackets, no "localhost".
  if (!/^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/.test(host)) return null;
  return host;
}

/** Cleans a stored or submitted list: valid hosts, no duplicates (or entries a broader one covers). */
export function sanitizeBlocklist(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const hosts: string[] = [];
  for (const item of list) {
    const host = typeof item === 'string' ? normalizeHost(item) : null;
    if (host && !hosts.includes(host)) hosts.push(host);
    if (hosts.length >= MAX_BLOCKLIST) break;
  }
  return hosts;
}

const hostMatches = (host: string, entry: string) => host === entry || host.endsWith(`.${entry}`);

/**
 * The blocklist entry that `url` falls under (exact host or any subdomain, any port, any case),
 * or null. Non-web URLs (data:, file:, about:, Jape's own pages) and Google sign-in never match.
 */
export function blockedEntryFor(url: string, blocklist: readonly string[]): string | null {
  let host: string;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  } catch {
    return null;
  }
  if (!host || NEVER_BLOCK.some((h) => hostMatches(host, h))) return null;
  return blocklist.find((entry) => hostMatches(host, entry)) ?? null;
}

// ---------- session time maths ----------

export interface FocusSession {
  startedAt: number;
  endsAt: number;
  /** Minutes the session was started with (before any "+5 min"). */
  plannedMinutes: number;
  blocklist: string[];
}

/** What the UI shows (sent on focus:state and pushed on focus:changed). */
export interface FocusState {
  session: FocusSession | null;
  /** The saved list of sites to block (what the next session starts with). */
  blocklist: string[];
  /** Minutes recorded today from finished sessions (the running one is added by the UI). */
  todayMinutes: number;
  /** Main's clock when this state was made, so the UI can correct for any skew. */
  now: number;
}

export const clampMinutes = (minutes: unknown): number | null => {
  const n = Math.round(Number(minutes));
  return Number.isFinite(n) && n >= MIN_MINUTES && n <= MAX_MINUTES ? n : null;
};

export function startSession(now: number, minutes: unknown, blocklist: unknown): FocusSession {
  const mins = clampMinutes(minutes);
  if (mins == null) throw new Error(`Pick a length between ${MIN_MINUTES} and ${MAX_MINUTES} minutes.`);
  const list = sanitizeBlocklist(blocklist);
  if (!list.length) throw new Error('Add at least one site to block.');
  return { startedAt: now, endsAt: now + mins * MINUTE, plannedMinutes: mins, blocklist: list };
}

export const remainingMs = (session: FocusSession, now: number): number => Math.max(0, session.endsAt - now);
export const isOver = (session: FocusSession, now: number): boolean => now >= session.endsAt;

/** Adds `minutes` to the end time, never leaving more than MAX_REMAINING_MINUTES to go. */
export function extendSession(session: FocusSession, minutes: number, now: number): FocusSession {
  if (isOver(session, now)) throw new Error('This focus session has already ended.');
  const add = Math.max(0, Math.round(minutes)) * MINUTE;
  const endsAt = Math.min(session.endsAt + add, now + MAX_REMAINING_MINUTES * MINUTE);
  return { ...session, endsAt: Math.max(endsAt, session.endsAt) };
}

/** Whole minutes focused when a session ends at `endedAt` (early or on time). */
export function focusedMinutes(session: FocusSession, endedAt: number): number {
  const end = Math.min(endedAt, session.endsAt);
  return Math.max(0, Math.floor((end - session.startedAt) / MINUTE));
}

/** Total length in minutes (planned plus any extensions). */
export const totalMinutes = (session: FocusSession): number => Math.round((session.endsAt - session.startedAt) / MINUTE);

/**
 * Reads a session saved in kv (after a restart). Returns it while it's still running, or as
 * `ended` when its end time passed while Jape was closed; garbage gives neither.
 */
export function restoreSession(raw: unknown, now: number): { running: FocusSession | null; ended: FocusSession | null } {
  const none = { running: null, ended: null };
  if (!raw || typeof raw !== 'object') return none;
  const r = raw as Record<string, unknown>;
  const startedAt = Number(r.startedAt);
  const endsAt = Number(r.endsAt);
  const plannedMinutes = Number(r.plannedMinutes);
  if (!Number.isFinite(startedAt) || !Number.isFinite(endsAt) || endsAt <= startedAt) return none;
  // A clock that jumped, or a hand-edited value: never trust a session longer than a day.
  if (endsAt - startedAt > 24 * 60 * MINUTE || startedAt > now + MINUTE) return none;
  const blocklist = sanitizeBlocklist(r.blocklist);
  if (!blocklist.length) return none;
  const fallback = Math.round((endsAt - startedAt) / MINUTE);
  const session: FocusSession = { startedAt, endsAt, plannedMinutes: Number.isFinite(plannedMinutes) && plannedMinutes > 0 ? plannedMinutes : fallback, blocklist };
  return isOver(session, now) ? { running: null, ended: session } : { running: session, ended: null };
}

// ---------- stats ----------

/** Minutes focused per local day ("2026-11-28" → 75). Only the last few weeks are kept. */
export type FocusStats = Record<string, number>;
const KEEP_DAYS = 60;

export const dayKey = (time: number): string => new Date(time).toLocaleDateString('en-CA');

export function sanitizeStats(raw: unknown): FocusStats {
  const stats: FocusStats = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return stats;
  for (const [day, value] of Object.entries(raw as Record<string, unknown>)) {
    const n = Number(value);
    if (/^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(n) && n > 0) stats[day] = Math.min(Math.round(n), 24 * 60);
  }
  return stats;
}

export function addFocusedMinutes(stats: FocusStats, day: string, minutes: number): FocusStats {
  const next = { ...stats };
  if (minutes > 0) next[day] = Math.min((next[day] ?? 0) + Math.round(minutes), 24 * 60);
  const days = Object.keys(next).sort();
  for (const old of days.slice(0, Math.max(0, days.length - KEEP_DAYS))) delete next[old];
  return next;
}

// ---------- labels ----------

/** "45 min", "1 h", "1 h 15 min". */
export function formatMinutes(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? `${h} h ${rest} min` : `${h} h`;
}

/** Countdown text: "24:59", "1:04:09". */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/** "18 min left", rounding up so the last seconds still say "1 min left". */
export const minutesLeftLabel = (ms: number): string => `${Math.max(1, Math.ceil(ms / MINUTE))} min left`;
