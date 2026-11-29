import { app, type BrowserWindow, type ContextMenuParams, type WebContents } from 'electron';
import { isWebUrl } from '../core/url';
import { DEFAULT_PARTITION, isAllowedPartition } from '../browser/partitions';
import type { WebSessions } from '../browser/web-sessions';

/**
 * Locks down every web page Jape shows:
 * - each <webview> gets a sandboxed, context-isolated renderer with no Node, in one of Jape's
 *   web sessions (never Jape's own); the UI can't give it a preload. The only page scripts are
 *   the ones sessions register for every page (ad blocker, password manager), in the isolated world;
 * - links that want a new window open as a tab instead;
 * - Jape's own UI window can never be navigated away (e.g. by a dropped file).
 */
export function installWebHardening(opts: {
  sessions: WebSessions;
  mainWindow: () => BrowserWindow | null;
  onPageContextMenu: (contents: WebContents, params: ContextMenuParams) => void;
}): void {
  const openTab = (url: string, background = false) => opts.mainWindow()?.webContents.send('open-tab', { url, background });

  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-attach-webview', (_e, webPreferences, params) => {
      delete webPreferences.preload;
      webPreferences.nodeIntegration = false;
      webPreferences.contextIsolation = true;
      webPreferences.sandbox = true;
      webPreferences.plugins = true; // Chromium's built-in PDF viewer (PDFs open in the tab instead of downloading)
      // Only Jape's own partitions (identities, private windows); anything else gets the default.
      params.partition = isAllowedPartition(params.partition) ? params.partition : DEFAULT_PARTITION;
      opts.sessions.get(params.partition); // set the session up (user agent, ad blocking…) before the page loads
    });

    if (contents.getType() === 'webview') {
      // The ad blocker injects its scriptlets with executeJavaScript, and each call made while a page
      // is still loading waits on 'did-stop-loading' — YouTube alone gets more than ten. They all
      // settle when loading stops, so allow more than Node's default of 10 before warning of a leak.
      contents.setMaxListeners(40);
      contents.setWindowOpenHandler(({ url, disposition, features }) => {
        if (!isWebUrl(url)) return { action: 'deny' };
        // Shift-click asks for a new window: Jape shows the page in Peek instead. Pop-ups a site opens
        // with a size (sign-in windows and the like) carry features and still open as tabs.
        if (disposition === 'new-window' && !features) opts.mainWindow()?.webContents.send('peek', { url });
        else openTab(url, disposition === 'background-tab');
        return { action: 'deny' };
      });
      contents.on('context-menu', (_e, params) => opts.onPageContextMenu(contents, params));
    } else if (contents.getType() === 'window') {
      // The Google sign-in window is a web page in the web session, so it may navigate.
      const isWebPage = () => opts.sessions.isWebSession(contents.session);
      contents.on('will-navigate', (e) => {
        if (!isWebPage()) e.preventDefault();
      });
      contents.setWindowOpenHandler(({ url }) => {
        if (isWebPage() && isWebUrl(url)) openTab(url);
        return { action: 'deny' };
      });
    }
  });
}
