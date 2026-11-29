import { protocol } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';

// Jape's own interface is served from jape-ui://app/… instead of file://. That lets the packaged
// app turn off file:// privileges entirely (an Electron security recommendation), and the scheme
// is registered only on Jape's own UI session, so web pages can't load or link to it.

export const UI_SCHEME = 'jape-ui';
export const UI_ORIGIN = `${UI_SCHEME}://app`;

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.map': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

/** Must run before the app is ready. */
export function registerUiScheme(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: UI_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } }]);
}

/**
 * Maps a jape-ui://app/<path> URL to a file inside `root`, or null if it would point anywhere else
 * (wrong host, "..", encoded traversal, absolute paths). Pure, so it can be unit-tested.
 */
export function resolveUiFile(url: string, root: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== `${UI_SCHEME}:` || u.host !== 'app') return null;
  let rel: string;
  try {
    rel = decodeURIComponent(u.pathname);
  } catch {
    return null;
  }
  if (rel.includes('\0')) return null;
  const base = path.resolve(root);
  const file = path.resolve(base, `.${rel === '/' ? '/index.html' : rel}`);
  return file.startsWith(base + path.sep) ? file : null;
}

/** Serves files from `root` (src/ui) on Jape's UI session. Works inside the packaged app.asar too. */
export function serveUi(root: string): void {
  protocol.handle(UI_SCHEME, async (request) => {
    const file = resolveUiFile(request.url, root);
    if (!file) return new Response('Not found', { status: 404 });
    try {
      const body = await fs.readFile(file);
      return new Response(body, { headers: { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' } });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
}
