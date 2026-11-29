// Outgoing-header side of Jape's privacy settings: third-party cookie blocking and Global Privacy
// Control. Runs as one transform in request-headers.ts (Electron allows one onBeforeSendHeaders
// listener per session).
//
// What this does and doesn't do, honestly:
//  - Third-party cookies: the Cookie header is removed from requests a page makes to *other* sites,
//    so embedded trackers can't recognise you across sites. Sites can still try to SET cookies in
//    those responses (the ad blocker owns onHeadersReceived, so Set-Cookie isn't stripped), but the
//    cookies are never sent back from a third-party context, which is what cross-site tracking needs.
//    Script-readable document.cookie inside a third-party iframe isn't affected.
//  - Global Privacy Control: the Sec-GPC: 1 request header is the signal (it's what the GPC spec and
//    laws like the CCPA rely on). The JavaScript property navigator.globalPrivacyControl is NOT set:
//    that would need a script injected into every page.

import type { OnBeforeSendHeadersListenerDetails } from 'electron';
import type { KeyValueStore } from '../database/kv';
import { localDay } from '../core/url';
import { isThirdPartyRequest } from './third-party';

type Details = Pick<OnBeforeSendHeadersListenerDetails, 'url' | 'resourceType'> & {
  webContents?: { getURL(): string } | null;
  frame?: { top: { url: string } | null } | null;
};

/** Removes every header named `name` (any letter case); returns whether one was there. */
export function removeHeader(headers: Record<string, string>, name: string): boolean {
  const lower = name.toLowerCase();
  let removed = false;
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lower) {
      delete headers[key];
      removed = true;
    }
  }
  return removed;
}

/** The URL of the top-level document of the page that made a request, if there is one. */
export function topLevelUrl(details: Details): string | null {
  try {
    const top = details.frame?.top;
    if (top?.url) return top.url;
  } catch {
    // the frame navigated away or was destroyed
  }
  try {
    return details.webContents?.getURL() || null;
  } catch {
    return null;
  }
}

/** Whether a request's Cookie header should be dropped because it goes to a third party. */
export function shouldStripCookies(details: Details): boolean {
  // A top-level navigation is the user going to a site: always first-party.
  if (details.resourceType === 'mainFrame') return false;
  return isThirdPartyRequest(details.url, topLevelUrl(details));
}

export function createPrivacyHeaders(opts: {
  settings: () => { blockThirdPartyCookies: boolean; globalPrivacyControl: boolean };
  onCookiesBlocked?: () => void;
}) {
  return (details: Details, headers: Record<string, string>): void => {
    const s = opts.settings();
    removeHeader(headers, 'Sec-GPC');
    if (s.globalPrivacyControl) headers['Sec-GPC'] = '1';
    if (s.blockThirdPartyCookies && Object.keys(headers).some((k) => k.toLowerCase() === 'cookie') && shouldStripCookies(details)) {
      removeHeader(headers, 'Cookie');
      opts.onCookiesBlocked?.();
    }
  };
}

export const STATS_KEY = 'privacy.stats';
const FLUSH_MS = 5000;

/**
 * Today's count of requests that had their cookies withheld. Counted in memory and written to the
 * kv store at most every few seconds (one database write per request would be wasteful).
 */
export function createPrivacyStats(kv: KeyValueStore, now: () => Date = () => new Date()) {
  const stored = kv.get<{ day?: unknown; thirdPartyCookiesBlocked?: unknown }>(STATS_KEY, {});
  let day = typeof stored.day === 'string' ? stored.day : localDay(now());
  let count = typeof stored.thirdPartyCookiesBlocked === 'number' && stored.thirdPartyCookiesBlocked >= 0 ? Math.floor(stored.thirdPartyCookiesBlocked) : 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const roll = () => {
    const today = localDay(now());
    if (today !== day) {
      day = today;
      count = 0;
    }
  };
  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    try {
      kv.set(STATS_KEY, { day, thirdPartyCookiesBlocked: count });
    } catch {
      // the database is already closed (quitting): the count is only a statistic
    }
  };

  return {
    cookieBlocked(): void {
      roll();
      count++;
      if (!timer) {
        timer = setTimeout(flush, FLUSH_MS);
        timer.unref?.();
      }
    },
    today(): { thirdPartyCookiesBlocked: number } {
      roll();
      return { thirdPartyCookiesBlocked: count };
    },
    flush,
    reset(): void {
      count = 0;
      day = localDay(now());
      flush();
    },
  };
}
export type PrivacyStats = ReturnType<typeof createPrivacyStats>;
