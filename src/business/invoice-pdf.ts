import fs from 'node:fs/promises';
import path from 'node:path';
import { app, BrowserWindow, dialog, session } from 'electron';
import type { ExportResult } from './types';

// Invoice and proposal pages are rendered in its own in-memory session so it shares nothing with web pages
// or Jape's UI, and every request other than the page itself is refused.
const PARTITION = 'jape-invoice-pdf';
let sessionReady = false;

function pdfSession() {
  const s = session.fromPartition(PARTITION, { cache: false });
  if (!sessionReady) {
    s.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !details.url.startsWith('data:') }));
    s.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    sessionReady = true;
  }
  return s;
}

/** Renders trusted-escaped invoice HTML to PDF bytes in a hidden, locked-down window. */
export async function htmlToPdf(html: string): Promise<Buffer> {
  const win = new BrowserWindow({
    show: false,
    width: 900,
    height: 1200,
    webPreferences: {
      session: pdfSession(),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      javascript: false,
      webgl: false,
      spellcheck: false,
    },
  });
  try {
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    return await win.webContents.printToPDF({ pageSize: 'A4', printBackground: true });
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}

/**
 * Asks where to save (defaulting to ~/Downloads/<fileName>) and writes the PDF there.
 * A cancelled dialog is not an error.
 */
export async function savePdf(opts: { html: string; fileName: string; parent: BrowserWindow | null; title?: string }): Promise<ExportResult> {
  const dialogOpts: Electron.SaveDialogOptions = {
    title: opts.title ?? 'Save invoice as PDF',
    defaultPath: path.join(app.getPath('downloads'), opts.fileName),
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
    properties: ['createDirectory', 'showOverwriteConfirmation'],
  };
  const { canceled, filePath } = opts.parent && !opts.parent.isDestroyed() ? await dialog.showSaveDialog(opts.parent, dialogOpts) : await dialog.showSaveDialog(dialogOpts);
  if (canceled || !filePath) return { cancelled: true };
  const target = /\.pdf$/i.test(filePath) ? filePath : `${filePath}.pdf`;
  const pdf = await htmlToPdf(opts.html);
  await fs.writeFile(target, pdf);
  return { cancelled: false, path: target };
}
