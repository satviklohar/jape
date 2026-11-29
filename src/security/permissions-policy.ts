// Which permission requests web pages get: allowed, asked about, or refused. Pure (no Electron), so
// every rule is unit-tested. permissions.ts feeds it what Chromium reports.
//
//  - harmless things (fullscreen, writing to the clipboard, pointer lock…) are allowed;
//  - camera, microphone, location, notifications, screen sharing, MIDI, reading the clipboard,
//    idle detection, window placement, keyboard lock, file editing, local network access, opening
//    other apps and embedded cookie access are ASKED about, per site;
//  - everything else (USB, serial, HID, sensors, payment handlers, unknown future permissions…) is
//    refused.
// Only an identifiable http(s) top-level site can be asked for; powerful features need a secure
// connection (https, or http://localhost which never leaves the computer).

import { getDomain, parse } from 'tldts-experimental';
import { parseKind, type Decision } from './permissions-kinds';

/** Granted without asking: they can't read anything about you or reach your devices. */
export const ALWAYS_ALLOW: ReadonlySet<string> = new Set([
  'fullscreen', // pages can only go fullscreen after a click, and Esc leaves it
  'clipboard-sanitized-write', // copy buttons; pages can't read the clipboard this way
  'pointerLock', // games and 3D viewers
  'background-sync',
  'screen-wake-lock', // keeps the screen on during a video or recipe
  'persistent-storage', // asks the browser not to evict the site's own storage
  'mediaKeySystem', // protected media playback
]);

/** Schemes a page may never hand to another app. */
const BLOCKED_EXTERNAL_SCHEMES = new Set([
  'javascript', 'data', 'file', 'vbscript', 'about', 'blob', 'filesystem', 'http', 'https', 'ws', 'wss',
  'chrome', 'chrome-extension', 'devtools', 'view-source', 'jape', 'ftp', 'smb', 'afp', 'nfs',
]);

export type Verdict =
  | { action: 'allow' }
  | { action: 'deny'; reason: string }
  | { action: 'ask'; origin: string; kinds: string[]; embeddedOrigin?: string };

/** "https://example.com" for http(s) URLs; null for anything else (about:, data:, file:…). */
export function originOf(url: unknown): string | null {
  if (typeof url !== 'string' || !url || url.length > 8192) return null;
  try {
    const u = new URL(url);
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || !u.hostname) return null;
    return u.origin;
  } catch {
    return null;
  }
}

/** A canonical http(s) origin, exactly as given (no path); null otherwise. Used to validate IPC input. */
export function cleanOrigin(value: unknown): string | null {
  const origin = originOf(value);
  return origin && origin === value ? origin : null;
}

export function isLocalhost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h.endsWith('.localhost') || h === '::1' || /^127(\.\d{1,3}){3}$/.test(h);
}

/** Chromium's "potentially trustworthy": https, or http on this computer. */
export function isSecureOrigin(origin: string): boolean {
  try {
    const u = new URL(origin);
    return u.protocol === 'https:' || (u.protocol === 'http:' && isLocalhost(u.hostname));
  } catch {
    return false;
  }
}

/** "www.bbc.co.uk" → "bbc.co.uk" (Public Suffix List, private domains included); IPs and localhost as is. */
export function registrableDomain(hostname: string): string | null {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) return null;
  const info = parse(host, { allowPrivateDomains: true, extractHostname: false });
  if (info.isIp) return host;
  return getDomain(host, { allowPrivateDomains: true, extractHostname: false }) ?? host;
}

const hostOfOrigin = (origin: string): string => {
  try {
    return new URL(origin).hostname;
  } catch {
    return '';
  }
};

function externalScheme(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  const m = /^([a-zA-Z][a-zA-Z0-9+.-]{0,31}):/.exec(url);
  if (!m) return null;
  const scheme = m[1].toLowerCase();
  return BLOCKED_EXTERNAL_SCHEMES.has(scheme) ? null : scheme;
}

export interface RequestDetails {
  isMainFrame?: boolean;
  requestingUrl?: string;
  securityOrigin?: string;
  mediaTypes?: string[];
  externalURL?: string;
}

/**
 * The kinds a permission request needs the user's answer for. `null` means Jape doesn't offer
 * this to web pages at all (refuse); ALWAYS_ALLOW permissions are handled before this.
 */
export function kindsForRequest(permission: string, details: RequestDetails, requestingOrigin: string | null): string[] | null {
  switch (permission) {
    case 'media': {
      const types = Array.isArray(details.mediaTypes) ? details.mediaTypes : [];
      const kinds = [...new Set(types.map((t) => (t === 'video' ? 'camera' : t === 'audio' ? 'microphone' : 'unknown')))];
      // An empty or unrecognised media request can't be described to the user: refuse it.
      return kinds.length && !kinds.includes('unknown') ? kinds : null;
    }
    case 'geolocation':
    case 'geolocation-approximate':
      return ['location'];
    case 'notifications':
      return ['notifications'];
    case 'display-capture':
      return ['screen'];
    case 'midi':
    case 'midiSysex':
      return ['midi'];
    case 'clipboard-read':
      return ['clipboard'];
    case 'idle-detection':
      return ['idle'];
    case 'window-management':
      return ['windows'];
    case 'keyboardLock':
      return ['keyboard'];
    case 'fileSystem':
      return ['files'];
    case 'local-network-access':
    case 'local-network':
    case 'loopback-network':
      return ['localNetwork'];
    case 'openExternal': {
      const scheme = externalScheme(details.externalURL);
      return scheme ? [`openExternal:${scheme}`] : null;
    }
    case 'storage-access': {
      // The embedded frame asks for its own cookies; the answer is about that one embedded site.
      const site = requestingOrigin ? registrableDomain(hostOfOrigin(requestingOrigin)) : null;
      const kind = site ? `storageAccess:${site}` : null;
      return kind && parseKind(kind) ? [kind] : null;
    }
    // top-level-storage-access doesn't say which site it is for, so it can't be asked honestly.
    default:
      return null;
  }
}

/** The kinds a permission *check* is about (checks never prompt; they read saved answers). */
export function kindsForCheck(permission: string, mediaType: string | undefined, requestingOrigin: string | null): string[] | null {
  if (permission === 'media') return mediaType === 'video' ? ['camera'] : mediaType === 'audio' ? ['microphone'] : null;
  if (permission === 'openExternal') return null; // a check doesn't say which app
  return kindsForRequest(permission, {}, requestingOrigin);
}

export interface EvaluateInput {
  permission: string;
  details: RequestDetails;
  /** The tab's current top-level URL (webContents.getURL()). */
  topUrl: string | null | undefined;
  /** False when there is nowhere to show a prompt (e.g. a sign-in window, or Jape's UI is gone). */
  canPrompt: boolean;
  /** The answer already given for this site, if any (temporary answers first, then saved ones). */
  lookup: (kind: string) => Decision | undefined;
}

export function evaluateRequest(input: EvaluateInput): Verdict {
  const { permission, details } = input;
  if (ALWAYS_ALLOW.has(permission)) return { action: 'allow' };

  const origin = originOf(input.topUrl ?? '');
  if (!origin) return { action: 'deny', reason: 'The page has no web address Jape can show you.' };

  // The frame that asked. Main-frame requests are the page itself; an embedded frame must be an
  // identifiable web origin too.
  const requesting = details.isMainFrame === true ? origin : originOf(details.requestingUrl) ?? originOf(details.securityOrigin);
  if (!requesting) return { action: 'deny', reason: 'The request came from a frame without a web address.' };

  const kinds = kindsForRequest(permission, details, requesting);
  if (!kinds) return { action: 'deny', reason: `Jape doesn't give web pages "${permission}".` };

  const needsSecure = kinds.some((k) => parseKind(k)?.base !== 'openExternal');
  if (needsSecure && (!isSecureOrigin(origin) || !isSecureOrigin(requesting)))
    return { action: 'deny', reason: 'Pages without a secure (https) connection can\'t use this.' };

  const states = kinds.map((k) => input.lookup(k));
  if (states.includes('block')) return { action: 'deny', reason: 'You blocked this for the site.' };
  const undecided = kinds.filter((_, i) => states[i] !== 'allow');
  if (!undecided.length) return { action: 'allow' };
  // Screen sharing: Jape's screen picker (src/media/screen-share.ts) is the consent — you choose what
  // to share or cancel — so tabs skip the separate Allow/Block step. A saved Block still refuses above.
  if (input.canPrompt && undecided.every((k) => parseKind(k)?.base === 'screen')) return { action: 'allow' };
  if (!input.canPrompt) return { action: 'deny', reason: 'There is nowhere to ask you about this.' };
  return { action: 'ask', origin, kinds: undecided, ...(requesting !== origin ? { embeddedOrigin: requesting } : {}) };
}

export interface CheckInput {
  permission: string;
  mediaType?: string;
  topUrl: string | null | undefined;
  requestingOrigin: string | null | undefined;
  lookup: (kind: string) => Decision | undefined;
}

/** Answers Chromium's "does this site already have X?" from saved answers only. */
export function evaluateCheck(input: CheckInput): boolean {
  if (ALWAYS_ALLOW.has(input.permission)) return true;
  const requesting = originOf(input.requestingOrigin ?? '');
  const origin = originOf(input.topUrl ?? '') ?? requesting;
  if (!origin) return false;
  const kinds = kindsForCheck(input.permission, input.mediaType, requesting ?? origin);
  if (!kinds) return false;
  const needsSecure = kinds.some((k) => parseKind(k)?.base !== 'openExternal');
  if (needsSecure && (!isSecureOrigin(origin) || (requesting && !isSecureOrigin(requesting)))) return false;
  return kinds.every((k) => input.lookup(k) === 'allow');
}
