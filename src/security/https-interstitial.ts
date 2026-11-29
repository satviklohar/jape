// Warning pages Jape shows in place of a page (HTTPS-Only fallback, Safe Browsing). Pure: builds
// HTML strings (every inserted value escaped) and the data: URLs main loads into the tab, and reads
// them back. Like the Focus block page they carry no scripts (CSP default-src 'none').
//
// Each page carries a marker with a random per-launch nonce and the one URL its "Continue" link
// opens. A navigation only counts as "the user chose to continue" when the tab is showing such a
// page with Jape's nonce — a web page can't make a tab show a data: URL, and can't know the nonce.

import { escapeHtml } from '../focus/block-page';

export { escapeHtml };

export type InterstitialKind = 'https' | 'sb';

export const INTERSTITIAL_MARKER = 'jape-interstitial';

export interface InterstitialInfo {
  kind: InterstitialKind;
  nonce: string;
  /** The URL the page's continue link opens. */
  target: string;
  host: string;
}

const unescapeHtml = (s: string) => s.replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code)));

/** Only http(s) URLs may become a link on a warning page. */
const linkable = (url: string) => /^https?:\/\//i.test(url);

export interface PageParts {
  kind: InterstitialKind;
  nonce: string;
  target: string;
  host: string;
  tone: 'warn' | 'danger';
  /** Page title (plain text). */
  title: string;
  /** Inline SVG markup (a constant, never user data). */
  icon: string;
  /** Pre-escaped HTML for the card. */
  body: string;
}

export function renderInterstitial(p: PageParts): string {
  const meta = (name: string, value: string) => `<meta name="${name}" content="${escapeHtml(value)}">`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
${meta(INTERSTITIAL_MARKER, p.kind)}
${meta(`${INTERSTITIAL_MARKER}-nonce`, p.nonce)}
${meta(`${INTERSTITIAL_MARKER}-host`, p.host)}
${meta(`${INTERSTITIAL_MARKER}-target`, p.target)}
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(p.title)}</title>
<style>
  :root { color-scheme: light dark; --bg: #f6f7f9; --card: #ffffff; --text: #16181d; --muted: #5f6672; --line: #e4e6eb; --tone: #b45309; --tone-soft: #fef3c7; --link: #2563eb; --mono: ui-monospace, "SF Mono", Menlo, monospace; }
  @media (prefers-color-scheme: dark) { :root { --bg: #111216; --card: #1b1c21; --text: #ecedf0; --muted: #9aa0ab; --line: #2b2d34; --tone: #fbbf24; --tone-soft: rgba(251, 191, 36, 0.14); --link: #7aa2ff; } }
  body.danger { --bg: #b3261e; --card: #ffffff; --text: #16181d; --muted: #5f6672; --line: #f0d4d2; --tone: #c5221f; --tone-soft: #fce8e6; --link: #c5221f; }
  @media (prefers-color-scheme: dark) { body.danger { --bg: #6e1712; --card: #1f1314; --text: #f6e9e8; --muted: #c9a9a6; --line: #4a2826; --tone: #ff8a80; --tone-soft: rgba(255, 138, 128, 0.14); --link: #ff8a80; } }
  * { box-sizing: border-box; }
  html, body { height: 100%; margin: 0; }
  body { display: grid; place-items: center; padding: 24px; background: var(--bg); color: var(--text); font: 14px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, system-ui, sans-serif; }
  main { width: min(560px, 100%); padding: 32px 34px 26px; border: 1px solid var(--line); border-radius: 14px; background: var(--card); box-shadow: 0 1px 2px rgba(15, 20, 30, 0.05), 0 12px 32px rgba(15, 20, 30, 0.10); }
  .icon { display: grid; place-items: center; width: 44px; height: 44px; margin-bottom: 18px; border-radius: 12px; background: var(--tone-soft); color: var(--tone); }
  h1 { margin: 0 0 10px; font-size: 20px; font-weight: 650; letter-spacing: -0.3px; }
  p { margin: 0 0 12px; color: var(--muted); overflow-wrap: anywhere; }
  p strong { color: var(--text); font-weight: 600; }
  code { padding: 1px 5px; border: 1px solid var(--line); border-radius: 5px; font: 12px var(--mono); }
  .hint { padding: 10px 12px; border-radius: 9px; background: var(--tone-soft); color: var(--text); }
  .actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 16px; margin-top: 20px; padding-top: 16px; border-top: 1px solid var(--line); font-size: 13px; }
  .actions a { color: var(--link); text-decoration: underline; text-underline-offset: 2px; overflow-wrap: anywhere; }
  .actions .quiet { color: var(--muted); font-size: 12px; }
  .small { font-size: 12px; }
</style>
</head>
<body class="${p.tone}">
<main role="alert">
  <div class="icon" aria-hidden="true">${p.icon}</div>
  ${p.body}
</main>
</body>
</html>`;
}

export const interstitialUrl = (html: string): string => `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;

/** Reads the marker back from a tab's URL; null when it isn't one of Jape's warning pages. */
export function readInterstitial(url: string): InterstitialInfo | null {
  if (!url.startsWith('data:text/html') || !url.includes(encodeURIComponent(`<meta name="${INTERSTITIAL_MARKER}"`))) return null;
  let html: string;
  try {
    html = decodeURIComponent(url.slice(url.indexOf(',') + 1));
  } catch {
    return null;
  }
  // Only the <head>: the markers are written there, before anything else that varies.
  const head = html.slice(0, html.indexOf('<meta http-equiv'));
  const read = (name: string) => {
    const m = new RegExp(`<meta name="${name}" content="([^"]*)">`).exec(head);
    return m ? unescapeHtml(m[1]) : null;
  };
  const kind = read(INTERSTITIAL_MARKER);
  const nonce = read(`${INTERSTITIAL_MARKER}-nonce`);
  const target = read(`${INTERSTITIAL_MARKER}-target`);
  const host = read(`${INTERSTITIAL_MARKER}-host`);
  if ((kind !== 'https' && kind !== 'sb') || !nonce || !target || host === null) return null;
  return { kind, nonce, target, host };
}

export const isInterstitialUrl = (url: string): boolean => readInterstitial(url) !== null;

// ---------- HTTPS-Only fallback ----------

const LOCK_OPEN_ICON =
  '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg>';

export type HttpsFailure = { kind: 'timeout' } | { kind: 'redirect' } | { kind: 'error'; code: number; description: string };

function failureText(f: HttpsFailure): string {
  if (f.kind === 'timeout') return 'its secure version didn\'t answer within 10 seconds';
  if (f.kind === 'redirect') return 'its secure version sent Jape straight back to the insecure one';
  const code = f.description ? ` <code>${escapeHtml(f.description)}</code>` : '';
  if (f.code <= -200 && f.code > -300) return `its certificate isn't valid${code}`;
  if (f.code === -102) return `it refused the secure connection${code}`;
  if (f.code === -118 || f.code === -7) return `the secure connection timed out${code}`;
  return `the secure connection failed${code}`;
}

export function buildHttpsInterstitial(opts: { nonce: string; httpUrl: string; host: string; failure: HttpsFailure }): string {
  const host = escapeHtml(opts.host);
  const target = linkable(opts.httpUrl) ? opts.httpUrl : '';
  const link = target ? `<a href="${escapeHtml(target)}">Continue to ${host} (not secure)</a>` : '';
  const body = `
  <h1>This site doesn't support a secure connection</h1>
  <p>HTTPS-Only mode is on, so Jape tried to open <strong>${host}</strong> over HTTPS. That didn't work: ${failureText(opts.failure)}.</p>
  <p>If you continue, the page loads over plain HTTP. Anyone on your network — public Wi-Fi, for example — could see or change what you send and receive. Don't enter passwords, payment or personal details.</p>
  <p class="hint small">Not sure? Use the Back button to leave. Continuing adds ${host} to your HTTPS exceptions; you can remove it in the Security Center.</p>
  <div class="actions"><span class="quiet">HTTPS-Only mode</span>${link}</div>`;
  return renderInterstitial({ kind: 'https', nonce: opts.nonce, target, host: opts.host, tone: 'warn', title: `Not secure · ${opts.host}`, icon: LOCK_OPEN_ICON, body });
}
