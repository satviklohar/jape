import { promises as fs } from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, clipboard, ClipboardItem, dialog, nativeImage, webContents, type SaveDialogOptions, type WebContents } from 'electron';
import type { UiIpc } from '../core/ui-ipc';
import type { WebSessions } from '../browser/web-sessions';
import { computeFullPageClip, decodePngDataUrl, isValidWcId, PNG_PREFIX, pngSize, sanitizeFileName, type LayoutMetrics } from './validate';

/**
 * Main-process side of the page tools: Reader view and Screenshot (channels tools:*).
 * Only Jape's UI can call these (UiIpc checks the sender); every argument is validated here.
 *
 *  tools:captureFullPage(wcId)            → { dataUrl, width, height, cut, pixelRatio }
 *  tools:copyImage(dataUrl)               → { ok: true }
 *  tools:saveImage(dataUrl, suggestedName) → { saved: false } | { saved: true, path }
 */
export function registerToolsIpc(ipc: UiIpc, deps: { sessions: WebSessions; ui: () => WebContents | null }): void {
  const busy = new Set<number>();

  ipc.handle('tools:captureFullPage', async (wcId: unknown) => {
    if (!isValidWcId(wcId)) throw new Error('Open a web page first.');
    const wc = webContents.fromId(wcId);
    if (!wc || wc.isDestroyed() || wc.getType() !== 'webview' || !deps.sessions.isWebSession(wc.session)) {
      throw new Error('That page is no longer open.');
    }
    if (busy.has(wcId)) throw new Error('A capture of this page is already running.');
    busy.add(wcId);
    try {
      return await captureFullPage(wc);
    } finally {
      busy.delete(wcId);
    }
  });

  ipc.handle('tools:copyImage', async (dataUrl: unknown) => {
    const bytes = decodePngDataUrl(dataUrl);
    const image = nativeImage.createFromDataURL(dataUrl as string);
    if (image.isEmpty()) throw new Error('Couldn’t read the image.');
    // Electron 45's clipboard is the W3C-style async API (write([ClipboardItem])); older
    // releases had clipboard.writeImage(nativeImage). Use whichever this build has.
    const legacy = (clipboard as unknown as { writeImage?: (img: Electron.NativeImage) => void }).writeImage;
    if (typeof legacy === 'function') legacy.call(clipboard, image);
    else await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(bytes)], { type: 'image/png' }) })]);
    return { ok: true };
  });

  ipc.handle('tools:saveImage', async (dataUrl: unknown, suggestedName: unknown) => {
    const bytes = decodePngDataUrl(dataUrl);
    const name = sanitizeFileName(suggestedName);
    const ui = deps.ui();
    const win = ui ? BrowserWindow.fromWebContents(ui) : null;
    const options: SaveDialogOptions = {
      title: 'Save screenshot',
      defaultPath: path.join(app.getPath('downloads'), name),
      buttonLabel: 'Save',
      filters: [{ name: 'PNG image', extensions: ['png'] }],
      properties: ['createDirectory', 'showOverwriteConfirmation'],
    };
    const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return { saved: false };
    let target = result.filePath;
    if (!/\.png$/i.test(target)) target += '.png';
    await fs.writeFile(target, bytes);
    return { saved: true, path: target };
  });
}

const CAPTURE_TIMEOUT_MS = 45_000;

function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    p,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function captureFullPage(wc: WebContents) {
  const dbg = wc.debugger;
  if (dbg.isAttached()) throw new Error('Close the developer tools for this page, then try again.');
  try {
    dbg.attach('1.3');
  } catch {
    throw new Error('Couldn’t capture the full page while the developer tools are open. Close them and try again.');
  }
  try {
    const metrics = (await withTimeout(dbg.sendCommand('Page.getLayoutMetrics'), 10_000, 'The page didn’t respond.')) as LayoutMetrics;
    const plan = computeFullPageClip(metrics);
    const shot = (await withTimeout(
      dbg.sendCommand('Page.captureScreenshot', {
        format: 'png',
        captureBeyondViewport: true,
        fromSurface: true,
        clip: plan.clip,
      }),
      CAPTURE_TIMEOUT_MS,
      'Capturing the page took too long. Try “Visible area” instead.',
    )) as { data?: string };
    if (!shot?.data) throw new Error('Chromium returned an empty image.');
    const bytes = Buffer.from(shot.data, 'base64');
    const size = pngSize(bytes);
    return {
      dataUrl: PNG_PREFIX + shot.data,
      width: size.width || plan.pixelWidth,
      height: size.height || plan.pixelHeight,
      cut: plan.cut,
      pixelRatio: plan.pixelRatio,
    };
  } catch (err) {
    if (wc.isDestroyed()) throw new Error('The page was closed during the capture.');
    throw err instanceof Error ? err : new Error(String(err));
  } finally {
    try {
      if (!wc.isDestroyed() && dbg.isAttached()) dbg.detach();
    } catch {
      /* already detached */
    }
  }
}
