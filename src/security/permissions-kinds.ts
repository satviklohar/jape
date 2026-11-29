// What a site can ask for, in Jape's own words. Pure and dependency-free: shared by the main
// process (policy, storage) and the React UI (labels, icons).
//
// A "kind" is one thing the user decides about. Most are plain ("camera"); two carry a qualifier
// because one answer must not cover everything:
//   openExternal:<scheme>     "open zoommtg: links in another app" — allowing Zoom isn't allowing every app
//   storageAccess:<site>      "let embedded <site> use its cookies here" — one embedded site at a time

export const BASE_KINDS = [
  'camera',
  'microphone',
  'location',
  'notifications',
  'screen',
  'midi',
  'clipboard',
  'idle',
  'windows',
  'keyboard',
  'files',
  'localNetwork',
  'openExternal',
  'storageAccess',
] as const;
export type BaseKind = (typeof BASE_KINDS)[number];

export type Decision = 'allow' | 'block';
export type PermissionState = Decision | 'ask';

/** Kinds that need a qualifier (`openExternal:zoommtg`). */
export const QUALIFIED_KINDS: ReadonlySet<BaseKind> = new Set<BaseKind>(['openExternal', 'storageAccess']);

/**
 * Allowed one request at a time and never remembered as "allow": a remembered "allow" would let the
 * site capture the screen or edit files again later without asking. Blocking can be remembered.
 */
export const ONE_SHOT_KINDS: ReadonlySet<BaseKind> = new Set<BaseKind>(['screen', 'files']);

/** Shown for every site in Site information, even before the site asked. */
export const PRIMARY_KINDS: readonly BaseKind[] = ['camera', 'microphone', 'location', 'notifications'];

/** Plain kinds a user can set ahead of time in Site information (the qualified ones only appear once a site asked). */
export const SETTABLE_KINDS: readonly BaseKind[] = BASE_KINDS.filter((k) => !QUALIFIED_KINDS.has(k));

/** Kinds counted as "sensitive access granted" in the Security Center. */
export const SENSITIVE_KINDS: ReadonlySet<BaseKind> = new Set<BaseKind>(['camera', 'microphone', 'location', 'notifications', 'midi', 'clipboard', 'windows', 'idle', 'localNetwork']);

const SCHEME_RE = /^[a-z][a-z0-9+.-]{0,31}$/;
const HOST_RE = /^(?=.{1,253}$)[a-z0-9-]+(\.[a-z0-9-]+)*$/;

export interface ParsedKind {
  base: BaseKind;
  qualifier: string | null;
}

/** Parses and validates a kind string; null for anything that isn't exactly one of ours. */
export function parseKind(value: unknown): ParsedKind | null {
  if (typeof value !== 'string' || value.length > 300) return null;
  const colon = value.indexOf(':');
  const base = (colon === -1 ? value : value.slice(0, colon)) as BaseKind;
  if (!BASE_KINDS.includes(base)) return null;
  if (!QUALIFIED_KINDS.has(base)) return colon === -1 ? { base, qualifier: null } : null;
  if (colon === -1) return null;
  const qualifier = value.slice(colon + 1);
  if (base === 'openExternal' && SCHEME_RE.test(qualifier)) return { base, qualifier };
  if (base === 'storageAccess' && HOST_RE.test(qualifier)) return { base, qualifier };
  return null;
}

export const isKind = (value: unknown): value is string => parseKind(value) !== null;
export const baseOf = (kind: string): BaseKind | null => parseKind(kind)?.base ?? null;
export const isOneShot = (kind: string): boolean => {
  const base = baseOf(kind);
  return base !== null && ONE_SHOT_KINDS.has(base);
};
export const isPermissionState = (v: unknown): v is PermissionState => v === 'allow' || v === 'block' || v === 'ask';

/** A site's partition, in words the user knows. Identity names live in the browser UI, not here. */
export function partitionLabel(partition: string): { label: string; type: 'personal' | 'identity' | 'private' } {
  if (partition === 'persist:jape') return { label: 'Personal', type: 'personal' };
  const id = /^persist:jape-id-([a-z0-9]+)$/.exec(partition)?.[1];
  if (id) return { label: `Identity ${id.slice(0, 4)}`, type: 'identity' };
  return { label: 'Private window', type: 'private' };
}

// ---------- payloads shared by main and the UI ----------

export interface PermissionRequestPayload {
  id: string;
  /** The top-level site asking (what the user sees in the address bar). */
  origin: string;
  kinds: string[];
  partition: string;
  isPrivate: boolean;
  /** The tab's page (webContents id), so the prompt only shows over that tab. */
  wcId: number;
  /** Set when a frame embedded from another site made the request. */
  embeddedOrigin?: string;
  /** When main gives up on it (ms since epoch); the prompt hides then. */
  expiresAt: number;
}

export interface SitePermissionRow {
  kind: string;
  state: PermissionState;
  /** False when the site can't use this kind at all here (e.g. camera on http://). */
  available: boolean;
}

export interface SitePermissionsView {
  partition: string;
  origin: string;
  isPrivate: boolean;
  secure: boolean;
  rows: SitePermissionRow[];
}

export interface StoredSite {
  partition: string;
  origin: string;
  isPrivate: boolean;
  decisions: Record<string, Decision>;
  updatedAt: number;
}

export interface PermissionsSummary {
  /** Sites (partition + origin) with at least one saved decision. */
  sites: number;
  /** Sites allowed at least one sensitive kind (camera, microphone, location, notifications…). */
  sitesWithSensitiveAccess: number;
  /** How many sites are allowed each kind. */
  allowed: Record<string, number>;
  blocked: number;
  /** Requests waiting for an answer right now. */
  pending: number;
}

export interface SiteCertificate {
  host: string;
  subjectName: string;
  issuerName: string;
  /** Seconds since epoch, as Chromium reports them. */
  validStart: number;
  validExpiry: number;
  fingerprint: string;
  /** Chromium's own verdict for this certificate (Jape never overrides it). */
  verified: boolean;
  verificationResult: string;
  seenAt: number;
}
