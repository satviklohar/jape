// Data shapes of the Developer workspace and validators for them. Pure (no Electron, no Node
// APIs) so both the main process and the React workspace can import it. Everything stored or
// received over IPC passes through a sanitize* function first: the renderer is untrusted.

export const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const;
export type Method = (typeof METHODS)[number];
export const BODY_TYPES = ['none', 'json', 'text', 'form'] as const;
export type BodyType = (typeof BODY_TYPES)[number];
export const AUTH_TYPES = ['none', 'bearer', 'basic', 'apikey'] as const;
export type AuthType = (typeof AUTH_TYPES)[number];

export interface KeyValueRow {
  id: string;
  enabled: boolean;
  key: string;
  value: string;
}

/** One flat object for every auth type, so switching type in the UI doesn't lose what was typed. */
export interface AuthConfig {
  type: AuthType;
  token: string;
  username: string;
  password: string;
  keyName: string;
  keyValue: string;
}

/** A request as the user edits it: may still contain {{variables}}. */
export interface RequestDraft {
  method: Method;
  url: string;
  params: KeyValueRow[];
  headers: KeyValueRow[];
  auth: AuthConfig;
  bodyType: BodyType;
  body: string;
  form: KeyValueRow[];
}

export interface SavedRequest {
  id: string;
  name: string;
  request: RequestDraft;
  updatedAt: number;
}

export interface Collection {
  id: string;
  name: string;
  requests: SavedRequest[];
}

export interface Environment {
  id: string;
  name: string;
  variables: KeyValueRow[];
}

export interface EnvironmentState {
  environments: Environment[];
  activeId: string | null;
}

export interface HistoryEntry {
  id: string;
  at: number;
  request: RequestDraft;
  status: number | null;
  elapsedMs: number | null;
  error: string | null;
}

export interface LocalSite {
  id: string;
  name: string;
  url: string;
}

/** Everything the workspace loads at start (dev:state). */
export interface DevState {
  collections: Collection[];
  environments: EnvironmentState;
  history: HistoryEntry[];
  sites: LocalSite[];
  /** False when the OS offers no secure storage, so secrets are stored as plain text. */
  encryption: boolean;
  warnings: string[];
}

/** A fully resolved request, sent to the main process (dev:send). */
export interface SendInput {
  id: string;
  method: Method;
  url: string;
  headers: [string, string][];
  body: string | null;
  /** Optional smaller body cap (bytes), e.g. for the Localhost "Check" button. */
  maxBytes?: number;
  /** Optional shorter timeout (ms), at most the 30 s default. */
  timeoutMs?: number;
}

export type SendResult =
  | {
      ok: true;
      status: number;
      statusText: string;
      headers: [string, string][];
      elapsedMs: number;
      /** Bytes received (at most the cap). */
      size: number;
      /** Content-Length when the server sent one, else null. */
      totalSize: number | null;
      truncated: boolean;
      binary: boolean;
      contentType: string;
      body: string;
      finalUrl: string;
      redirected: boolean;
    }
  | { ok: false; kind: 'invalid' | 'network' | 'timeout' | 'cancelled'; error: string; elapsedMs: number };

export const LIMITS = {
  name: 200,
  url: 8000,
  key: 1000,
  value: 20000,
  body: 5 * 1024 * 1024,
  rows: 200,
  collections: 200,
  requestsPerCollection: 1000,
  environments: 100,
  variables: 500,
  history: 50,
  /** History is a convenience: bodies bigger than this aren't kept there (saved requests keep up to 5 MB). */
  historyBody: 256 * 1024,
  sites: 200,
} as const;

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : typeof v === 'number' ? String(v).slice(0, max) : '');
const oneOf = <T extends string>(list: readonly T[], v: unknown, fallback: T): T => (list.includes(v as T) ? (v as T) : fallback);
const list = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);
const time = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

/** Random id for rows and records (not security sensitive). */
export const newId = (): string => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
/** Keeps a valid, not-yet-used id or makes a new one, so ids stay unique within a list. */
function cleanId(v: unknown, used: Set<string>): string {
  let id = typeof v === 'string' && ID_RE.test(v) && !used.has(v) ? v : newId();
  while (used.has(id)) id = newId();
  used.add(id);
  return id;
}

export const emptyAuth = (): AuthConfig => ({ type: 'none', token: '', username: '', password: '', keyName: 'X-API-Key', keyValue: '' });

export const emptyDraft = (): RequestDraft => ({
  method: 'GET',
  url: '',
  params: [],
  headers: [],
  auth: emptyAuth(),
  bodyType: 'none',
  body: '',
  form: [],
});

export const newRow = (key = '', value = ''): KeyValueRow => ({ id: newId(), enabled: true, key, value });

export function sanitizeRows(input: unknown, max: number = LIMITS.rows): KeyValueRow[] {
  const used = new Set<string>();
  return list(input, max)
    .filter(isObject)
    .map((r) => ({ id: cleanId(r.id, used), enabled: r.enabled !== false, key: str(r.key, LIMITS.key), value: str(r.value, LIMITS.value) }));
}

export function sanitizeAuth(input: unknown): AuthConfig {
  const a = isObject(input) ? input : {};
  return {
    type: oneOf(AUTH_TYPES, a.type, 'none'),
    token: str(a.token, LIMITS.value),
    username: str(a.username, LIMITS.key),
    password: str(a.password, LIMITS.value),
    keyName: typeof a.keyName === 'string' ? a.keyName.slice(0, LIMITS.key) : 'X-API-Key',
    keyValue: str(a.keyValue, LIMITS.value),
  };
}

export function sanitizeDraft(input: unknown): RequestDraft {
  const d = isObject(input) ? input : {};
  return {
    method: oneOf(METHODS, typeof d.method === 'string' ? d.method.toUpperCase() : d.method, 'GET'),
    url: str(d.url, LIMITS.url),
    params: sanitizeRows(d.params),
    headers: sanitizeRows(d.headers),
    auth: sanitizeAuth(d.auth),
    bodyType: oneOf(BODY_TYPES, d.bodyType, 'none'),
    body: str(d.body, LIMITS.body),
    form: sanitizeRows(d.form),
  };
}

const nameOr = (v: unknown, fallback: string) => str(v, LIMITS.name).trim() || fallback;

export function sanitizeCollections(input: unknown): Collection[] {
  const used = new Set<string>();
  return list(input, LIMITS.collections)
    .filter(isObject)
    .map((c) => {
      const usedReq = new Set<string>();
      return {
        id: cleanId(c.id, used),
        name: nameOr(c.name, 'Untitled collection'),
        requests: list(c.requests, LIMITS.requestsPerCollection)
          .filter(isObject)
          .map((r) => ({ id: cleanId(r.id, usedReq), name: nameOr(r.name, 'Untitled request'), request: sanitizeDraft(r.request), updatedAt: time(r.updatedAt) })),
      };
    });
}

export function sanitizeEnvironments(input: unknown): EnvironmentState {
  const e = isObject(input) ? input : {};
  const used = new Set<string>();
  const environments = list(e.environments, LIMITS.environments)
    .filter(isObject)
    .map((env) => ({ id: cleanId(env.id, used), name: nameOr(env.name, 'Untitled environment'), variables: sanitizeRows(env.variables, LIMITS.variables) }));
  const activeId = typeof e.activeId === 'string' && environments.some((env) => env.id === e.activeId) ? e.activeId : null;
  return { environments, activeId };
}

export function sanitizeHistoryEntry(input: unknown, used = new Set<string>()): HistoryEntry | null {
  if (!isObject(input)) return null;
  const status = typeof input.status === 'number' && Number.isInteger(input.status) && input.status >= 0 && input.status < 1000 ? input.status : null;
  const elapsedMs = typeof input.elapsedMs === 'number' && Number.isFinite(input.elapsedMs) && input.elapsedMs >= 0 ? Math.round(input.elapsedMs) : null;
  const request = sanitizeDraft(input.request);
  if (request.body.length > LIMITS.historyBody) request.body = '';
  return {
    id: cleanId(input.id, used),
    at: time(input.at) || Date.now(),
    request,
    status,
    elapsedMs,
    error: typeof input.error === 'string' && input.error ? input.error.slice(0, 500) : null,
  };
}

export function sanitizeHistory(input: unknown): HistoryEntry[] {
  const used = new Set<string>();
  return list(input, LIMITS.history)
    .map((h) => sanitizeHistoryEntry(h, used))
    .filter((h): h is HistoryEntry => h !== null);
}

/** Accepts "localhost:3000" or "http://…"; returns a normalised http(s) URL or null. */
export function normalizeSiteUrl(input: unknown): string | null {
  const raw = str(input, LIMITS.url).trim();
  if (!raw) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`;
  try {
    const url = new URL(withScheme);
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !url.hostname) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function sanitizeSites(input: unknown): LocalSite[] {
  const used = new Set<string>();
  const out: LocalSite[] = [];
  for (const s of list(input, LIMITS.sites)) {
    if (!isObject(s)) continue;
    const url = normalizeSiteUrl(s.url);
    if (!url) continue;
    out.push({ id: cleanId(s.id, used), name: nameOr(s.name, url), url });
  }
  return out;
}
