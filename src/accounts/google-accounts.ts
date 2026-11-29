import { EMAIL_RE } from '../core/url';
import { cleanProfile, type Profile } from './profile';

// Pure parsing for Google's account endpoints, kept free of Electron so it can be unit-tested.

export const GOOGLE_SIGN_IN_URL = `https://accounts.google.com/ServiceLogin?hl=en&continue=${encodeURIComponent('https://myaccount.google.com/')}`;
export const GOOGLE_ACCOUNTS_URL = 'https://accounts.google.com/ListAccounts?gpsia=1&source=ChromiumBrowser&json=standard';
/** Cookies that belong to a Google sign-in. */
export const GOOGLE_COOKIE_DOMAIN = /(^|\.)(google\.[a-z.]+|youtube\.com|gmail\.com)$/;

/**
 * Parses ListAccounts, which looks like
 * ["gaia.l.a.r", [["gaia.l.a", 1, name, email, photoUrl, ...], ...]]
 * and returns the first (active) account.
 */
export function parseListAccounts(text: string): Profile | null {
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\)\]\}'\s*/, ''));
  } catch {
    return null;
  }
  const accounts = Array.isArray(data) && Array.isArray(data[1]) ? (data[1] as unknown[]) : [];
  for (const a of accounts) {
    if (!Array.isArray(a)) continue;
    const email = a.find((v): v is string => typeof v === 'string' && EMAIL_RE.test(v));
    if (email) return cleanProfile({ email, name: a[2], picture: a[4], provider: 'google' });
  }
  return null;
}

/** Finds the first email address in a page's text (fallback when ListAccounts can't be read). */
export function findEmailInText(text: string): Profile | null {
  const email = text.match(/[^\s@]+@[^\s@]+\.[^\s@]{2,}/)?.[0];
  return email ? cleanProfile({ email, provider: 'google' }) : null;
}

/**
 * Google refuses sign-in from browsers it thinks are embedded in an app, so the sign-in window
 * presents itself as Firefox (the approach other Electron browsers use).
 */
export function signInUserAgent(platform: NodeJS.Platform): string {
  const os = platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10.15' : platform === 'win32' ? 'Windows NT 10.0; Win64; x64' : 'X11; Linux x86_64';
  return `Mozilla/5.0 (${os}; rv:145.0) Gecko/20100101 Firefox/145.0`;
}

/** Removes the app-name and Electron tokens so sites see plain Chrome. */
export const plainChromeUserAgent = (ua: string): string => ua.replace(/ (?:jape|Electron)\/\S+/gi, '');
