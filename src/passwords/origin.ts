// Origin rules for the password manager. Pure, so they can be unit-tested.
//
// A login belongs to an exact origin (scheme + host + port), like in Chrome: a password saved on
// https://accounts.example.com is never offered on https://example.com or http://accounts.example.com.

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Turns what a user typed ("example.com", "https://example.com/login") or a stored URL into an
 * origin. Only http(s); anything else returns null.
 */
export function normalizeOrigin(input: unknown): string | null {
  let s = typeof input === 'string' ? input.trim() : '';
  if (!s || s.length > 2048 || /\s/.test(s)) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `https://${s}`;
  try {
    const url = new URL(s);
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || !url.hostname) return null;
    return url.origin;
  } catch {
    return null;
  }
}

const isLocalHost = (hostname: string) => LOCAL_HOSTS.has(hostname) || hostname.endsWith('.localhost');

/** Pages Jape captures logins from and fills into: https, or plain http only on this computer. */
export function isSecureOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    if (url.origin !== origin) return false;
    return url.protocol === 'https:' || (url.protocol === 'http:' && isLocalHost(url.hostname));
  } catch {
    return false;
  }
}

/**
 * The origin a message from a web page may act for, worked out from the sending frame (never from
 * the message). Only top-level documents whose origin matches their own URL count: that rules out
 * iframes, about:blank / data: documents (which inherit or hide their origin) and opaque origins.
 */
export function pageOrigin(frame: { origin: string; url: string; isMainFrame: boolean }): string | null {
  if (!frame.isMainFrame || !frame.origin || frame.origin === 'null') return null;
  let urlOrigin: string;
  try {
    urlOrigin = new URL(frame.url).origin;
  } catch {
    return null;
  }
  if (urlOrigin !== frame.origin) return null;
  return isSecureOrigin(frame.origin) ? frame.origin : null;
}

/** "example.com" or "localhost:3000" for showing an origin to the user. */
export function displayHost(origin: string): string {
  try {
    return new URL(origin).host;
  } catch {
    return origin;
  }
}
