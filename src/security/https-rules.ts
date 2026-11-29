import { getDomain } from 'tldts-experimental';
// HTTPS-Only mode: which http:// addresses get upgraded, and how. Pure — no Electron.

export const HTTPS_EXCEPTIONS_KEY = 'sec.httpsExceptions';
export const MAX_HTTPS_EXCEPTIONS = 1000;
/** How long the https:// version may take to start answering before Jape gives up on it. */
export const HTTPS_TIMEOUT_MS = 10_000;

/** Lower-case, without a trailing dot or IPv6 brackets: "Example.COM." → "example.com". */
export function normalizeHost(host: unknown): string {
  return String(host ?? '')
    .trim()
    .toLowerCase()
    .replace(/^\[(.*)\]$/, '$1')
    .replace(/\.+$/, '');
}

/** The host of a URL, normalized; '' when it doesn't parse. */
export function urlHost(url: string): string {
  try {
    return normalizeHost(new URL(url).hostname);
  } catch {
    return '';
  }
}

function ipv4(host: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  return parts.every((n) => n <= 255) ? parts : null;
}

// Names that only mean something on the local network and can never get a public certificate.
const LOCAL_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home.arpa'];

/**
 * True for addresses on this computer or the local network, where https:// usually isn't set up
 * and can't be: localhost, loopback, private and link-local ranges, single-label intranet names
 * ("router", "nas") and local-only domains (.local, .localhost, .internal, .lan, .home.arpa).
 */
export function isLocalOrPrivateHost(rawHost: string): boolean {
  const host = normalizeHost(rawHost);
  if (!host) return true;
  if (host === 'localhost' || LOCAL_SUFFIXES.some((s) => host.endsWith(s))) return true;
  const v4 = ipv4(host);
  if (v4) {
    const [a, b] = v4;
    return (
      a === 127 || // loopback
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) || // link-local
      (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT / Tailscale
      a === 0
    );
  }
  if (host.includes(':')) {
    // IPv6: loopback, unspecified, unique-local (fc00::/7), link-local (fe80::/10), IPv4-mapped private.
    if (host === '::1' || host === '::') return true;
    if (/^f[cd][0-9a-f]{2}:/.test(host) || /^fe[89ab][0-9a-f]:/.test(host)) return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(host);
    return mapped ? isLocalOrPrivateHost(mapped[1]) : false;
  }
  // A single label ("router", "intranet") is resolved on the local network.
  return !host.includes('.');
}

/** True when exactly `host` is in the exception list (allowing example.com doesn't allow its subdomains). */
/** Exceptions are per site, like Firefox's: an exception for neverssl.com covers www. and other subdomains. */
export function hasHttpsException(host: string, exceptions: readonly string[]): boolean {
  const h = normalizeHost(host);
  return exceptions.some((e) => h === e || h.endsWith(`.${e}`));
}

/** The site an exception is saved for: the registrable domain (eTLD+1), or the host itself for IPs etc. */
export function exceptionSiteFor(host: string): string {
  const h = normalizeHost(host);
  return getDomain(h, { allowPrivateDomains: true }) ?? h;
}

/** The https:// form of an http:// URL (same host, port, path and query), or null. */
export function httpsUpgradeUrl(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:') return null;
  u.protocol = 'https:'; // the default port 80 is dropped by URL itself; other ports are kept
  return u.href;
}

/**
 * The URL to load instead of `url` when HTTPS-Only mode is on, or null to load `url` as it is
 * (it isn't http://, it's a local address, or the user chose to allow plain http for the site).
 */
export function upgradeFor(url: string, exceptions: readonly string[]): string | null {
  if (!/^http:\/\//i.test(url)) return null;
  const host = urlHost(url);
  if (!host || isLocalOrPrivateHost(host) || hasHttpsException(host, exceptions)) return null;
  return httpsUpgradeUrl(url);
}

/** Cleans a stored/received exception list: valid hostnames only, deduped, capped. */
export function sanitizeExceptions(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const out = new Set<string>();
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const host = normalizeHost(item);
    if (host && host.length <= 253 && /^[a-z0-9.\-:_]+$/.test(host) && !host.startsWith('.')) out.add(host);
    if (out.size >= MAX_HTTPS_EXCEPTIONS) break;
  }
  return [...out];
}

/**
 * Main-frame load errors that don't say anything about https:// in particular — the site would
 * fail over http:// too (no DNS, offline). Those show the normal error page, not the HTTPS one.
 * ERR_ABORTED (-3) means the load was stopped or replaced.
 */
const NOT_HTTPS_SPECIFIC = new Set([-3, -21 /* NETWORK_CHANGED */, -105 /* NAME_NOT_RESOLVED */, -106 /* INTERNET_DISCONNECTED */, -137 /* NAME_RESOLUTION_FAILED */]);

/** True when a failed https:// attempt means "this site doesn't do https" (refused, cert, TLS, reset…). */
export const isHttpsFallbackError = (errorCode: number): boolean => errorCode < 0 && !NOT_HTTPS_SPECIFIC.has(errorCode);
