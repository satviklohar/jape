// Which requests are "third-party", for third-party cookie blocking. Pure, so it can be unit-tested.
//
// Two URLs are the same site when their registrable domains (eTLD+1) match, using the Public Suffix
// List — including its private section, so alice.github.io and bob.github.io are different sites,
// as are two *.co.uk domains. IP addresses and single-label hosts (localhost, intranet names) are
// their own site.

import { getDomain, parse } from 'tldts-experimental';

const WEB_SCHEMES = new Set(['http:', 'https:', 'ws:', 'wss:']);

/** "www.bbc.co.uk" → "bbc.co.uk"; "1.2.3.4" → "1.2.3.4"; "localhost" → "localhost". */
export function registrableDomain(hostname: string): string | null {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) return null;
  const info = parse(host, { allowPrivateDomains: true, extractHostname: false });
  if (info.isIp) return host;
  return getDomain(host, { allowPrivateDomains: true, extractHostname: false }) ?? host;
}

/** The site (registrable domain) of an http(s)/ws(s) URL, or null for anything else. */
export function siteOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return WEB_SCHEMES.has(u.protocol) && u.hostname ? registrableDomain(u.hostname) : null;
  } catch {
    return null;
  }
}

/**
 * Sites run by one company that sign you in across several domains. Cookies flow freely between
 * members of a group, so signing in to YouTube with a Google account (or Outlook with a Microsoft
 * account) keeps working. Kept deliberately small: only first-party account, mail and document
 * domains — never an owner's ad or analytics domains (doubleclick.net, google-analytics.com,
 * clarity.ms…), which stay blocked when embedded in other sites.
 *
 * A group only lifts blocking *between its own members*: youtube.com embedded on some other site is
 * still third-party there.
 */
export const SAME_OWNER_GROUPS: readonly { owner: string; domains: readonly string[]; anySuffix?: readonly string[] }[] = [
  {
    owner: 'Google',
    // google.com, google.co.uk, google.de… (any public suffix)
    anySuffix: ['google'],
    domains: ['youtube.com', 'gmail.com', 'googleusercontent.com', 'googleapis.com', 'gstatic.com'],
  },
  {
    owner: 'Microsoft',
    domains: ['microsoft.com', 'microsoftonline.com', 'live.com', 'office.com', 'sharepoint.com', 'outlook.com', 'onedrive.com'],
  },
  { owner: 'Apple', domains: ['apple.com', 'icloud.com'] },
];

/**
 * The same-owner group of a host, or null. Uses the ICANN registrable domain (ignoring the private
 * part of the suffix list) so e.g. tenant.sharepoint.com and *.googleapis.com map to their owner.
 */
export function ownerOf(hostname: string): string | null {
  const info = parse(hostname.toLowerCase().replace(/\.$/, ''), { allowPrivateDomains: false, extractHostname: false });
  if (info.isIp || !info.domain) return null;
  for (const group of SAME_OWNER_GROUPS) {
    if (group.domains.includes(info.domain)) return group.owner;
    if (info.domainWithoutSuffix && info.isIcann && group.anySuffix?.includes(info.domainWithoutSuffix)) return group.owner;
  }
  return null;
}

const hostnameOf = (url: string): string => {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
};

/**
 * True when a request to `requestUrl` made by a page whose top-level document is `topUrl` goes to
 * another site. Returns false when that can't be told (no top-level page, or it isn't a web page,
 * such as about:blank or Jape's own pages) — blocking is about cross-site tracking by web pages.
 */
export function isThirdPartyRequest(requestUrl: string, topUrl: string | null | undefined): boolean {
  const top = siteOf(topUrl);
  const target = siteOf(requestUrl);
  if (!top || !target || top === target) return false;
  const owner = ownerOf(hostnameOf(requestUrl));
  return !(owner && owner === ownerOf(hostnameOf(topUrl as string)));
}
