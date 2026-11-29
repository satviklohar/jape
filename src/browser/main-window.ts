import { BrowserWindow, nativeTheme } from 'electron';
import path from 'node:path';
import type { Settings } from '../settings/settings';
import { UI_ORIGIN } from './ui-protocol';

/** Creates the browser window and loads Jape's UI into it. */
export function createMainWindow(opts: {
  appRoot: string;
  preload: string;
  settings: Settings;
  signedIn: boolean;
  show?: boolean;
}): BrowserWindow {
  const { settings } = opts;
  const dark = settings.theme ? settings.theme === 'dark' : nativeTheme.shouldUseDarkColors;
  const isMac = process.platform === 'darwin';
  const win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 560,
    minHeight: 400,
    title: 'Jape',
    icon: path.join(opts.appRoot, 'build', 'icon.png'),
    show: opts.show ?? true,
    backgroundColor: dark ? '#141519' : '#eceef3',
    // On macOS the sidebar runs up to the top edge around the window buttons, like Arc.
    ...(isMac ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 16, y: 18 } } : {}),
    webPreferences: {
      preload: opts.preload,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true,
    },
  });
  // Pass the look and sign-in state up front so the UI paints correctly on the first frame.
  const query = new URLSearchParams({
    theme: dark ? 'dark' : 'light',
    accent: settings.accent,
    sidebar: settings.sidebarCollapsed ? 'collapsed' : 'open',
    signedIn: opts.signedIn ? '1' : '0',
    platform: process.platform,
  });
  win.loadURL(`${UI_ORIGIN}/index.html?${query}`);
  return win;
}
