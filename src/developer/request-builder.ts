// Turns a RequestDraft (what the user edits, with {{variables}}) into a SendInput (what the main
// process sends). Pure, so the rules are unit-tested and the UI can show problems before sending.

import { checkJson, formatJsonError } from './json-check';
import type { Environment, KeyValueRow, Method, RequestDraft, SendInput } from './model';

const VAR_RE = /\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g;

/** Enabled variables of an environment; a later row with the same name wins. */
export function variablesOf(env: Environment | null | undefined): Map<string, string> {
  const vars = new Map<string, string>();
  for (const row of env?.variables ?? []) if (row.enabled && row.key.trim()) vars.set(row.key.trim(), row.value);
  return vars;
}

/** Replaces {{name}} with its value; names with no value are left as-is and added to `missing`. */
export function substitute(text: string, vars: Map<string, string>, missing: Set<string>): string {
  return text.replace(VAR_RE, (whole, name: string) => {
    if (vars.has(name)) return vars.get(name)!;
    missing.add(name);
    return whole;
  });
}

/** Every {{name}} used anywhere in the text fields of a draft. */
export function variablesUsed(draft: RequestDraft): Set<string> {
  const used = new Set<string>();
  for (const text of draftTexts(draft)) for (const m of text.matchAll(VAR_RE)) used.add(m[1]);
  return used;
}

/** Names used in the draft that the environment doesn't define. */
export function missingVariables(draft: RequestDraft, env: Environment | null | undefined): string[] {
  const vars = variablesOf(env);
  return [...variablesUsed(draft)].filter((name) => !vars.has(name));
}

function draftTexts(d: RequestDraft): string[] {
  const rows = (rs: KeyValueRow[]) => rs.filter((r) => r.enabled).flatMap((r) => [r.key, r.value]);
  const auth =
    d.auth.type === 'bearer' ? [d.auth.token] : d.auth.type === 'basic' ? [d.auth.username, d.auth.password] : d.auth.type === 'apikey' ? [d.auth.keyName, d.auth.keyValue] : [];
  const body = d.bodyType === 'json' || d.bodyType === 'text' ? [d.body] : d.bodyType === 'form' ? rows(d.form) : [];
  return [d.url, ...rows(d.params), ...rows(d.headers), ...auth, ...body];
}

const safeDecode = (s: string): string => {
  try {
    return decodeURIComponent(s.replace(/\+/g, ' '));
  } catch {
    return s;
  }
};

/**
 * Splits "https://x/y?a=1&b=two#top" into the part before "?" and its query pairs (decoded).
 * Works on text with {{variables}} in it, so it doesn't use the URL parser.
 */
export function splitUrlQuery(url: string): { base: string; params: { key: string; value: string }[] } {
  const noHash = url.split('#')[0];
  const q = noHash.indexOf('?');
  if (q < 0) return { base: noHash, params: [] };
  const params = noHash
    .slice(q + 1)
    .split('&')
    .filter(Boolean)
    .map((pair) => {
      const eq = pair.indexOf('=');
      return eq < 0 ? { key: safeDecode(pair), value: '' } : { key: safeDecode(pair.slice(0, eq)), value: safeDecode(pair.slice(eq + 1)) };
    });
  return { base: noHash.slice(0, q), params };
}

/** Appends encoded query pairs to a URL that may already have a query; drops any #fragment. */
export function buildUrl(base: string, params: { key: string; value: string }[]): string {
  const clean = base.split('#')[0];
  const pairs = params.filter((p) => p.key !== '').map((p) => `${encodeURIComponent(p.key)}=${encodeURIComponent(p.value)}`);
  if (!pairs.length) return clean;
  const sep = !clean.includes('?') ? '?' : clean.endsWith('?') || clean.endsWith('&') ? '' : '&';
  return clean + sep + pairs.join('&');
}

/** Adds http:// when no scheme is given and checks the result is a usable http(s) URL. */
export function normalizeRequestUrl(raw: string): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, error: 'Enter a URL.' };
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^[^:/]+:\d/.test(trimmed) ? trimmed : `http://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return { ok: false, error: `"${trimmed}" isn't a valid URL.` };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { ok: false, error: `Only http:// and https:// URLs can be sent (got ${url.protocol}).` };
  if (!url.hostname) return { ok: false, error: 'The URL has no host.' };
  return { ok: true, url: url.href };
}

const HEADER_NAME_RE = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

/** Base64 of the UTF-8 bytes of a string (btoa alone only handles Latin-1). */
export function utf8ToBase64(text: string): string {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export const methodAllowsBody = (m: Method): boolean => m !== 'GET' && m !== 'HEAD';

export type PrepareResult = { ok: true; request: SendInput } | { ok: false; errors: string[] };

/**
 * Resolves variables, builds the URL, applies auth and encodes the body. Collects every problem
 * (unknown variables, bad URL, invalid JSON, bad header names) instead of stopping at the first.
 */
export function prepareRequest(draft: RequestDraft, env: Environment | null | undefined, id: string): PrepareResult {
  const vars = variablesOf(env);
  const missing = new Set<string>();
  const errors: string[] = [];
  const sub = (s: string) => substitute(s, vars, missing);
  const enabledPairs = (rows: KeyValueRow[]) => rows.filter((r) => r.enabled && r.key.trim() !== '').map((r) => ({ key: sub(r.key.trim()), value: sub(r.value) }));

  const rawUrl = buildUrl(sub(draft.url.trim()), enabledPairs(draft.params));
  const headers = new Map<string, [string, string]>(); // lower-case name → [name, value]
  const setHeader = (name: string, value: string) => headers.set(name.toLowerCase(), [name, value]);
  for (const { key, value } of enabledPairs(draft.headers)) setHeader(key, value);

  const auth = draft.auth;
  if (auth.type === 'bearer') {
    const token = sub(auth.token).trim();
    if (!token) errors.push('Bearer auth is selected but the token is empty.');
    else setHeader('Authorization', `Bearer ${token}`);
  } else if (auth.type === 'basic') {
    setHeader('Authorization', `Basic ${utf8ToBase64(`${sub(auth.username)}:${sub(auth.password)}`)}`);
  } else if (auth.type === 'apikey') {
    const name = sub(auth.keyName).trim();
    if (!name) errors.push('API key auth is selected but the header name is empty.');
    else setHeader(name, sub(auth.keyValue));
  }

  let body: string | null = null;
  const contentType = (type: string) => !headers.has('content-type') && setHeader('Content-Type', type);
  if (draft.bodyType !== 'none') {
    if (!methodAllowsBody(draft.method)) {
      errors.push(`${draft.method} requests can't have a body. Set Body to "None" or pick another method.`);
    } else if (draft.bodyType === 'json') {
      body = sub(draft.body);
      if (body.trim() === '') errors.push('The JSON body is empty. Set Body to "None" to send no body.');
      else {
        const check = checkJson(body);
        if (!check.ok) errors.push(`The JSON body is invalid. ${formatJsonError(check.error)}`);
      }
      contentType('application/json');
    } else if (draft.bodyType === 'text') {
      body = sub(draft.body);
      contentType('text/plain;charset=UTF-8');
    } else {
      body = new URLSearchParams(enabledPairs(draft.form).map((p): [string, string] => [p.key, p.value])).toString();
      contentType('application/x-www-form-urlencoded');
    }
  }

  if (missing.size) {
    const names = [...missing].map((n) => `{{${n}}}`).join(', ');
    errors.unshift(env ? `Unknown variables in environment "${env.name}": ${names}.` : `Unknown variables (no environment selected): ${names}.`);
  }

  const url = normalizeRequestUrl(rawUrl);
  if (!url.ok && !missing.size) errors.push(url.error);

  for (const [name, value] of headers.values()) {
    if (!HEADER_NAME_RE.test(name)) errors.push(`"${name}" isn't a valid header name (no spaces or special characters).`);
    if (/[\r\n\0]/.test(value)) errors.push(`The value of header "${name}" contains a line break.`);
  }

  if (errors.length || !url.ok) return { ok: false, errors };
  return { ok: true, request: { id, method: draft.method, url: url.url, headers: [...headers.values()], body } };
}
