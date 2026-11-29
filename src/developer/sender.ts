// Sends API Playground requests. The fetch function is injected: Electron's net.fetch in the app
// (Chromium's network stack, so no CORS), a fake in tests. Every failure comes back as a
// SendResult with a readable message; nothing here throws to the IPC caller.

import { METHODS, type Method, type SendInput, type SendResult } from './model';
import { methodAllowsBody } from './request-builder';

export const SEND_TIMEOUT_MS = 30_000;
export const MAX_BODY_BYTES = 5 * 1024 * 1024;
const MAX_REQUEST_BODY = 20 * 1024 * 1024;

export type FetchLike = (
  url: string,
  init: { method: string; headers: [string, string][]; body?: string; signal: AbortSignal; redirect: 'follow' },
) => Promise<Response>;

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

export function sanitizeSendInput(input: unknown): { ok: true; value: SendInput } | { ok: false; error: string } {
  if (!isObject(input)) return { ok: false, error: 'Invalid request.' };
  const { id, method, url, headers, body, maxBytes, timeoutMs } = input;
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) return { ok: false, error: 'Invalid request id.' };
  if (!METHODS.includes(method as Method)) return { ok: false, error: 'Unsupported HTTP method.' };
  if (typeof url !== 'string' || url.length > 16_000) return { ok: false, error: 'Invalid URL.' };
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, error: 'Invalid URL.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return { ok: false, error: 'Only http:// and https:// URLs can be sent.' };
  if (!Array.isArray(headers) || headers.length > 300) return { ok: false, error: 'Invalid headers.' };
  const cleanHeaders: [string, string][] = [];
  for (const h of headers) {
    if (!Array.isArray(h) || h.length !== 2 || typeof h[0] !== 'string' || typeof h[1] !== 'string') return { ok: false, error: 'Invalid headers.' };
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(h[0]) || /[\r\n\0]/.test(h[1]) || h[1].length > 64_000) return { ok: false, error: `Invalid header "${h[0].slice(0, 80)}".` };
    cleanHeaders.push([h[0], h[1]]);
  }
  if (body !== null && body !== undefined && (typeof body !== 'string' || body.length > MAX_REQUEST_BODY)) return { ok: false, error: 'Invalid or too large request body (max 20 MB).' };
  const cleanBody = typeof body === 'string' ? body : null;
  if (cleanBody !== null && !methodAllowsBody(method as Method)) return { ok: false, error: `${method} requests can't have a body.` };
  const positive = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(Math.floor(v), max) : undefined);
  const cap = positive(maxBytes, MAX_BODY_BYTES);
  const timeout = positive(timeoutMs, SEND_TIMEOUT_MS);
  return {
    ok: true,
    value: { id, method: method as Method, url: parsed.href, headers: cleanHeaders, body: cleanBody, ...(cap ? { maxBytes: cap } : {}), ...(timeout ? { timeoutMs: timeout } : {}) },
  };
}

const NET_ERRORS: Record<string, string> = {
  ERR_CONNECTION_REFUSED: 'Connection refused: nothing is listening at that address and port.',
  ECONNREFUSED: 'Connection refused: nothing is listening at that address and port.',
  ERR_NAME_NOT_RESOLVED: "Couldn't find the server: the host name doesn't resolve (check the URL or your DNS).",
  ENOTFOUND: "Couldn't find the server: the host name doesn't resolve (check the URL or your DNS).",
  ERR_INTERNET_DISCONNECTED: "You're offline.",
  ERR_CONNECTION_RESET: 'The connection was reset by the server.',
  ECONNRESET: 'The connection was reset by the server.',
  ERR_CONNECTION_CLOSED: 'The server closed the connection without a response.',
  ERR_EMPTY_RESPONSE: 'The server closed the connection without a response.',
  ERR_CONNECTION_TIMED_OUT: 'Connecting to the server timed out.',
  ERR_ADDRESS_UNREACHABLE: 'The server address is unreachable.',
  ERR_SSL_PROTOCOL_ERROR: 'TLS handshake failed: the server may not speak HTTPS on this port (try http://).',
  ERR_TOO_MANY_REDIRECTS: 'Too many redirects.',
  ERR_INVALID_HTTP_RESPONSE: 'The server sent an invalid HTTP response.',
  ERR_UNSAFE_PORT: 'Chromium blocks requests to this port for safety.',
  ERR_BLOCKED_BY_CLIENT: 'The request was blocked.',
};

/** Readable text for a fetch failure (Chromium "net::ERR_…" errors and Node error codes). */
export function describeNetError(err: unknown): string {
  const e = err as { message?: unknown; cause?: { code?: unknown; message?: unknown } } | null;
  const message = String(e?.message ?? err ?? 'Unknown error');
  const code = /net::(ERR_[A-Z_]+)/.exec(message)?.[1] ?? (typeof e?.cause?.code === 'string' ? e.cause.code : undefined);
  if (code && NET_ERRORS[code]) return `${NET_ERRORS[code]} (${code})`;
  if (code?.startsWith('ERR_CERT_') || /certificate/i.test(message)) return `The server's TLS certificate isn't trusted (${code ?? message}).`;
  if (code) return `Request failed (${code}).`;
  const cause = e?.cause?.message ? `: ${String(e.cause.message)}` : '';
  return `Request failed: ${message}${cause}`;
}

const TEXT_TYPE_RE = /^(text\/|application\/(json|xml|javascript|ecmascript|x-www-form-urlencoded|graphql|yaml|x-yaml|toml|csv|x-ndjson|problem\+json|problem\+xml|xhtml\+xml|ld\+json|manifest\+json)|image\/svg\+xml)|[+](json|xml)(;|$)/i;

const BINARY_TYPE_RE = /^(image|audio|video|font)\/|^application\/(octet-stream|pdf|zip|gzip|x-gzip|x-tar|x-7z-compressed|wasm|x-protobuf|protobuf|vnd\.ms-|msword)/i;

/** Whether a body should be shown as text: by Content-Type, else by looking for NUL bytes. */
export function looksTextual(contentType: string, bytes: Uint8Array): boolean {
  const type = contentType.split(';')[0].trim();
  if (TEXT_TYPE_RE.test(type)) return true;
  if (BINARY_TYPE_RE.test(type)) return false;
  return !bytes.subarray(0, 2048).includes(0);
}

function decode(bytes: Uint8Array, contentType: string): string {
  const charset = /charset="?([^";\s]+)/i.exec(contentType)?.[1];
  try {
    return new TextDecoder(charset || 'utf-8').decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

/** Reads at most `max` bytes of the body and stops the download after that. */
async function readCapped(response: Response, max: number): Promise<{ bytes: Uint8Array; truncated: boolean }> {
  if (!response.body) return { bytes: new Uint8Array(0), truncated: false };
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (size + value.byteLength > max) {
      chunks.push(value.subarray(0, max - size));
      size = max;
      truncated = true;
      await reader.cancel().catch(() => {});
      break;
    }
    chunks.push(value);
    size += value.byteLength;
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.byteLength;
  }
  return { bytes, truncated };
}

export function createSender(fetchFn: FetchLike, opts: { timeoutMs?: number; maxBytes?: number } = {}) {
  const defaultTimeout = opts.timeoutMs ?? SEND_TIMEOUT_MS;
  const defaultMax = opts.maxBytes ?? MAX_BODY_BYTES;
  const inFlight = new Map<string, { controller: AbortController; cancelled: boolean }>();

  return {
    async send(input: unknown): Promise<SendResult> {
      const started = performance.now();
      const elapsed = () => Math.round(performance.now() - started);
      const clean = sanitizeSendInput(input);
      if (!clean.ok) return { ok: false, kind: 'invalid', error: clean.error, elapsedMs: 0 };
      const req = clean.value;
      if (inFlight.has(req.id)) return { ok: false, kind: 'invalid', error: 'A request with this id is already running.', elapsedMs: 0 };

      const entry = { controller: new AbortController(), cancelled: false };
      inFlight.set(req.id, entry);
      let timedOut = false;
      const timeoutMs = Math.min(req.timeoutMs ?? defaultTimeout, defaultTimeout);
      const timer = setTimeout(() => {
        timedOut = true;
        entry.controller.abort();
      }, timeoutMs);
      try {
        const response = await fetchFn(req.url, {
          method: req.method,
          headers: req.headers,
          ...(req.body !== null ? { body: req.body } : {}),
          signal: entry.controller.signal,
          redirect: 'follow',
        });
        const { bytes, truncated } = await readCapped(response, req.maxBytes ?? defaultMax);
        const contentType = response.headers.get('content-type') ?? '';
        const declared = Number(response.headers.get('content-length'));
        const binary = bytes.byteLength > 0 && !looksTextual(contentType, bytes);
        return {
          ok: true,
          status: response.status,
          statusText: response.statusText,
          headers: [...response.headers],
          elapsedMs: elapsed(),
          size: bytes.byteLength,
          totalSize: Number.isFinite(declared) && response.headers.has('content-length') ? declared : null,
          truncated,
          binary,
          contentType,
          body: binary ? '' : decode(bytes, contentType),
          finalUrl: response.url || req.url,
          redirected: response.redirected,
        };
      } catch (err) {
        if (entry.cancelled) return { ok: false, kind: 'cancelled', error: 'Request cancelled.', elapsedMs: elapsed() };
        if (timedOut) return { ok: false, kind: 'timeout', error: `No complete response after ${timeoutMs >= 1000 ? `${Math.round(timeoutMs / 1000)} seconds` : `${timeoutMs} ms`}: the request timed out.`, elapsedMs: elapsed() };
        return { ok: false, kind: 'network', error: describeNetError(err), elapsedMs: elapsed() };
      } finally {
        clearTimeout(timer);
        inFlight.delete(req.id);
      }
    },

    /** Aborts a running request; returns whether one was running. */
    cancel(id: unknown): boolean {
      const entry = typeof id === 'string' ? inFlight.get(id) : undefined;
      if (!entry) return false;
      entry.cancelled = true;
      entry.controller.abort();
      return true;
    },

    running: () => inFlight.size,
  };
}
export type Sender = ReturnType<typeof createSender>;
