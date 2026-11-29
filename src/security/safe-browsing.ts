// Google Safe Browsing Lookup API (v4) client. Pure apart from the injected fetch, so it is tested
// without the network. Main passes Electron's net.fetch.
//
// Every check fails open: no key, an API problem, a timeout or the network being down never stops a
// page from loading — it just isn't checked (and sec:sbStatus says why).

import { isLocalOrPrivateHost } from './https-rules';

export const THREAT_TYPES = ['MALWARE', 'SOCIAL_ENGINEERING', 'UNWANTED_SOFTWARE', 'POTENTIALLY_HARMFUL_APPLICATION'] as const;
export type ThreatType = (typeof THREAT_TYPES)[number];

export const LOOKUP_ENDPOINT = 'https://safebrowsing.googleapis.com/v4/threatMatches:find';
export const LOOKUP_TIMEOUT_MS = 3_000;
/** How long a "not listed" answer is trusted (and the longest a match is cached for). */
export const CACHE_MS = 30 * 60_000;
const MAX_CACHE = 5_000;
const MAX_BACKOFF_MS = 30 * 60_000;

// ---------- URLs ----------

interface Canonical {
  scheme: string;
  host: string;
  path: string;
  query: string; // with the leading "?", or ''
  isIp: boolean;
}

/** A simplified form of Safe Browsing's URL canonicalization (on top of WHATWG URL parsing). */
export function canonicalize(url: string): Canonical | null {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  const host = u.hostname.replace(/^\.+|\.+$/g, '').replace(/\.{2,}/g, '.');
  if (!host) return null;
  const isIp = /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.startsWith('[');
  const path = (u.pathname || '/').replace(/\/{2,}/g, '/');
  return { scheme: u.protocol.slice(0, -1), host: u.port ? `${host}:${u.port}` : host, path, query: u.search, isIp };
}

/** The key Jape caches verdicts (and "continue anyway" choices) under: host, path and query, no scheme. */
export function cacheKey(url: string): string | null {
  const c = canonicalize(url);
  return c ? `${c.host}${c.path}${c.query}` : null;
}

/**
 * The host-suffix / path-prefix expressions Safe Browsing lists can match, e.g. for
 * http://a.b.c/1/2.html?param=1: a.b.c/1/2.html?param=1, a.b.c/1/2.html, a.b.c/, a.b.c/1/, b.c/…
 */
export function lookupExpressions(url: string): string[] {
  const c = canonicalize(url);
  if (!c) return [];
  const bareHost = c.host.replace(/:\d+$/, '');
  const hosts = [bareHost];
  if (!c.isIp) {
    const parts = bareHost.split('.');
    for (let k = Math.min(5, parts.length - 1); k >= 2; k--) hosts.push(parts.slice(-k).join('.'));
  }
  const paths: string[] = [];
  if (c.query) paths.push(c.path + c.query);
  paths.push(c.path);
  const segments = c.path.split('/').slice(1, -1); // directories only
  let prefix = '/';
  for (let i = 0; i <= segments.length && i < 4; i++) {
    paths.push(prefix);
    if (i < segments.length) prefix += `${segments[i]}/`;
  }
  const out: string[] = [];
  for (const h of new Set(hosts)) for (const p of new Set(paths)) out.push(h + p);
  return [...new Set(out)];
}

/** Pages worth checking: http(s) on the public internet. */
export function shouldCheck(url: string): boolean {
  const c = canonicalize(url);
  return !!c && !isLocalOrPrivateHost(c.host.replace(/:\d+$/, '').replace(/^\[(.*)\]$/, '$1'));
}

// ---------- API ----------

export function buildLookupBody(url: string, clientVersion = '1.0'): Record<string, unknown> {
  const c = canonicalize(url);
  const entries = new Set<string>();
  if (c) {
    entries.add(url.split('#')[0]);
    for (const e of lookupExpressions(url)) entries.add(`${c.scheme}://${e}`);
  }
  return {
    client: { clientId: 'jape-browser', clientVersion },
    threatInfo: {
      threatTypes: [...THREAT_TYPES],
      platformTypes: ['ANY_PLATFORM'],
      threatEntryTypes: ['URL'],
      threatEntries: [...entries].map((u) => ({ url: u })),
    },
  };
}

// Most severe first: what the warning page talks about when a URL is on several lists.
const SEVERITY: ThreatType[] = ['MALWARE', 'SOCIAL_ENGINEERING', 'UNWANTED_SOFTWARE', 'POTENTIALLY_HARMFUL_APPLICATION'];

/** "300s" / "1.5s" → milliseconds. */
const parseDuration = (d: unknown): number | null => {
  const m = /^(\d+(?:\.\d+)?)s$/.exec(String(d ?? ''));
  return m ? Math.round(Number(m[1]) * 1000) : null;
};

/** The threat an API answer reports (null = not listed) and how long Google says to cache a match. */
export function parseLookupResponse(json: unknown): { threat: ThreatType | null; cacheMs: number } {
  const matches = json && typeof json === 'object' && Array.isArray((json as { matches?: unknown }).matches) ? (json as { matches: unknown[] }).matches : [];
  let threat: ThreatType | null = null;
  let cacheMs = CACHE_MS;
  for (const m of matches) {
    if (!m || typeof m !== 'object') continue;
    const type = (m as { threatType?: unknown }).threatType as ThreatType;
    if (!THREAT_TYPES.includes(type)) continue;
    if (!threat || SEVERITY.indexOf(type) < SEVERITY.indexOf(threat)) threat = type;
    const d = parseDuration((m as { cacheDuration?: unknown }).cacheDuration);
    if (d !== null) cacheMs = Math.min(cacheMs, d);
  }
  return { threat, cacheMs: Math.max(60_000, cacheMs) };
}

/** A short, key-free explanation of an API error answer. */
export function describeApiError(status: number, json: unknown): string {
  const message = String((json as { error?: { message?: unknown } } | null)?.error?.message ?? '');
  if (status === 400 && /api key/i.test(message)) return 'Google rejected the API key (not valid). Check it and save it again.';
  if (status === 401 || status === 403)
    return 'This key can\'t use the Safe Browsing API. Enable "Safe Browsing API" for the key\'s Google Cloud project, and check the key\'s restrictions.';
  if (status === 429) return 'The key\'s Safe Browsing quota is used up; pages aren\'t being checked until it resets.';
  if (status >= 500) return `Safe Browsing is unavailable right now (HTTP ${status}); pages aren't being checked.`;
  return `Safe Browsing returned HTTP ${status}${message ? `: ${message.slice(0, 160)}` : ''}.`;
}

export interface FetchLike {
  (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }): Promise<{
    ok: boolean;
    status: number;
    json(): Promise<unknown>;
  }>;
}

export interface SafeBrowsingClient {
  /** Looks a URL up (cache first). Resolves to the threat, or null when it isn't listed or couldn't be checked. */
  check(url: string): Promise<ThreatType | null>;
  /** The cached verdict: a threat, null (checked, clean), or undefined (not checked recently). */
  cached(url: string): ThreatType | null | undefined;
  /** The last problem talking to the API (cleared by the next successful lookup). */
  lastError(): string | null;
  /** Forget cached verdicts, errors and back-off (e.g. after the key changes). */
  reset(): void;
}

export function createSafeBrowsingClient(opts: {
  fetch: FetchLike;
  getKey: () => string | null;
  now?: () => number;
  timeoutMs?: number;
  clientVersion?: string;
}): SafeBrowsingClient {
  const now = opts.now ?? Date.now;
  const timeoutMs = opts.timeoutMs ?? LOOKUP_TIMEOUT_MS;
  const cache = new Map<string, { threat: ThreatType | null; expires: number }>();
  const inflight = new Map<string, Promise<ThreatType | null>>();
  let error: string | null = null;
  let failures = 0;
  let backoffUntil = 0;

  function remember(key: string, threat: ThreatType | null, ms: number): void {
    cache.delete(key);
    cache.set(key, { threat, expires: now() + ms });
    if (cache.size > MAX_CACHE) {
      const t = now();
      for (const [k, v] of cache) if (v.expires <= t) cache.delete(k);
      while (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value as string);
    }
  }

  function cached(url: string): ThreatType | null | undefined {
    const key = cacheKey(url);
    const hit = key ? cache.get(key) : undefined;
    if (!hit) return undefined;
    if (hit.expires <= now()) {
      cache.delete(key!);
      return undefined;
    }
    return hit.threat;
  }

  async function lookup(url: string, key: string, apiKey: string): Promise<ThreatType | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await opts.fetch(`${LOOKUP_ENDPOINT}?key=${encodeURIComponent(apiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildLookupBody(url, opts.clientVersion)),
        signal: controller.signal,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        error = describeApiError(res.status, json);
        failures++;
        backoffUntil = now() + Math.min(MAX_BACKOFF_MS, 60_000 * 2 ** (failures - 1));
        return null;
      }
      const { threat, cacheMs } = parseLookupResponse(json);
      remember(key, threat, threat ? cacheMs : CACHE_MS);
      error = null;
      failures = 0;
      backoffUntil = 0;
      return threat;
    } catch {
      error = controller.signal.aborted
        ? `Safe Browsing didn't answer within ${Math.round(timeoutMs / 1000)} seconds, so that page loaded unchecked.`
        : 'Couldn\'t reach Safe Browsing (offline?), so pages are loading unchecked.';
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    cached,
    async check(url) {
      if (!shouldCheck(url)) return null;
      const key = cacheKey(url)!;
      const hit = cached(url);
      if (hit !== undefined) return hit;
      const apiKey = opts.getKey();
      if (!apiKey || now() < backoffUntil) return null;
      let pending = inflight.get(key);
      if (!pending) {
        pending = lookup(url, key, apiKey).finally(() => inflight.delete(key));
        inflight.set(key, pending);
      }
      return pending;
    },
    lastError: () => error,
    reset() {
      cache.clear();
      error = null;
      failures = 0;
      backoffUntil = 0;
    },
  };
}
