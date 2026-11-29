// The page a blocked site is replaced with during a focus session. Pure: builds an HTML string
// (every inserted value escaped) and the data: URL that main loads into the tab.

export const BLOCK_PAGE_MARKER = 'jape-focus-block';

export function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"'`]/g, (c) => `&#${c.charCodeAt(0)};`);
}

export function buildBlockPage(opts: { host: string; minutesLeft: string }): string {
  const host = escapeHtml(opts.host);
  const left = escapeHtml(opts.minutesLeft);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="${BLOCK_PAGE_MARKER}" content="1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Blocked · ${host}</title>
<style>
  :root { color-scheme: light dark; --bg: #f6f7f9; --card: #ffffff; --text: #16181d; --muted: #6b7280; --line: #e4e6eb; --accent: #2563eb; }
  @media (prefers-color-scheme: dark) { :root { --bg: #111216; --card: #1b1c21; --text: #ecedf0; --muted: #9aa0ab; --line: #2b2d34; --accent: #7aa2ff; } }
  * { box-sizing: border-box; }
  html, body { height: 100%; margin: 0; }
  body { display: grid; place-items: center; padding: 24px; background: var(--bg); color: var(--text); font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, system-ui, sans-serif; }
  main { width: min(440px, 100%); padding: 32px 32px 28px; border: 1px solid var(--line); border-radius: 14px; background: var(--card); text-align: center; box-shadow: 0 1px 2px rgba(15, 20, 30, 0.05), 0 12px 32px rgba(15, 20, 30, 0.06); }
  .icon { display: grid; place-items: center; width: 44px; height: 44px; margin: 0 auto 16px; border-radius: 12px; background: color-mix(in srgb, var(--accent) 14%, transparent); color: var(--accent); }
  h1 { margin: 0 0 6px; font-size: 17px; font-weight: 650; letter-spacing: -0.2px; overflow-wrap: anywhere; }
  p { margin: 0; color: var(--muted); }
  .left { display: inline-flex; align-items: center; gap: 6px; margin-top: 18px; padding: 5px 11px; border: 1px solid var(--line); border-radius: 999px; font-size: 12.5px; font-weight: 600; font-variant-numeric: tabular-nums; }
  .left::before { content: ""; width: 7px; height: 7px; border-radius: 50%; background: var(--accent); }
</style>
</head>
<body>
<main>
  <div class="icon" aria-hidden="true"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></svg></div>
  <h1>${host} is blocked during your focus session</h1>
  <p>It opens again by itself when the session ends. To change this, open Focus from the Tools menu.</p>
  <div class="left">${left}</div>
</main>
</body>
</html>`;
}

export const blockPageUrl = (opts: { host: string; minutesLeft: string }): string =>
  `data:text/html;charset=utf-8,${encodeURIComponent(buildBlockPage(opts))}`;

export const isBlockPageUrl = (url: string): boolean =>
  url.startsWith('data:text/html') && url.includes(encodeURIComponent(`<meta name="${BLOCK_PAGE_MARKER}"`));
