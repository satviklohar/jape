import { app, BrowserWindow, nativeTheme, session } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from './database/db';
import { createKeyValueStore } from './database/kv';
import { importLegacyJson } from './database/legacy-import';
import { createSettingsStore } from './settings/settings';
import { createProfileStore } from './accounts/profile';
import { createGoogleSignIn } from './accounts/google-sign-in';
import { plainChromeUserAgent } from './accounts/google-accounts';
import { createBookmarksStore } from './bookmarks/bookmarks-store';
import { createHistoryStore } from './history/history-store';
import { createSiteTimeStore } from './history/site-time-store';
import { createNotesStore } from './notes/notes-store';
import { createSessionStore } from './tabs/session-store';
import { createDownloadManager } from './downloads/download-manager';
import { identityIdOf, isAllowedPartition, isPrivatePartition } from './browser/partitions';
import { createIdentitiesStore } from './browser/identities';
import { createAdblock } from './security/adblock';
import { installWebHardening } from './security/web-hardening';
import { createRequestHeaders } from './security/request-headers';
import { registerSitePermissions } from './security/permissions';
import { registerNavigationGuard } from './security/navigation-guard';
import { registerPrivacy } from './security/privacy';
import { registerPerformance } from './perf/perf-ipc';
import { registerScreenShare } from './media/screen-share';
import { registerSearchShortcuts } from './search/shortcuts';
import { buildAppMenu } from './browser/app-menu';
import { showPageMenu } from './browser/context-menus';
import { createMainWindow } from './browser/main-window';
import { createWebSessions } from './browser/web-sessions';
import { registerUiScheme, serveUi } from './browser/ui-protocol';
import { registerIdentityIpc } from './browser/identities-ipc';
import { setUpDefaultBrowser } from './browser/default-browser';
import { registerIpc } from './core/ipc';
import { createUiIpc } from './core/ui-ipc';
import { registerDeveloperIpc } from './developer/developer-ipc';
import { registerBusinessIpc } from './business/business-ipc';
import { registerAiIpc } from './ai/ai-ipc';
import { registerPasswordsIpc } from './passwords/passwords-ipc';
import { registerToolsIpc } from './tools/tools-ipc';
import { registerFocusIpc } from './focus/focus-ipc';
import { registerPanelsIpc } from './panels/panels-ipc';
import { runSmokeTest } from './core/smoke-test';
import { runDemoShots } from './core/demo-shots';

const APP_NAME = 'Jape';
const APP_ROOT = app.getAppPath();
const SMOKE = process.env.JAPE_SMOKE === '1';
// JAPE_DEMO_SHOTS=<dir>: marketing screenshots with demo data (core/demo-shots.ts). Separate from the smoke test.
const DEMO_SHOTS = SMOKE ? '' : process.env.JAPE_DEMO_SHOTS ?? '';
const HIDDEN = SMOKE || !!DEMO_SHOTS;

app.setName(APP_NAME);
if (HIDDEN) {
  // The smoke test (and demo screenshots) never touch real data: a throwaway profile, and downloads into a temp folder.
  app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'jape-smoke-')));
  app.setPath('downloads', fs.mkdtempSync(path.join(os.tmpdir(), 'jape-smoke-downloads-')));
}

// Jape's interface is served from jape-ui:// (see browser/ui-protocol.ts); must be set up before ready.
registerUiScheme();

// One Jape at a time per profile: a second launch focuses the existing window.
if (!app.requestSingleInstanceLock()) app.quit();

let mainWindow: BrowserWindow | null = null;
const ui = () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null);

// Links from other apps (Jape as the default browser). Set up before 'ready' so none are missed.
const defaultBrowser = setUpDefaultBrowser({
  ui,
  focus: () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  },
});

app.on('second-instance', () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

app.whenReady().then(async () => {
  serveUi(path.join(APP_ROOT, 'src', 'ui'));
  const userData = app.getPath('userData');
  fs.mkdirSync(userData, { recursive: true });
  const db = openDatabase(path.join(userData, 'jape.db'));
  if (importLegacyJson(db, path.join(userData, 'jape.json'))) console.log('Imported data from jape.json');
  app.on('will-quit', () => db.close());

  const kv = createKeyValueStore(db);
  const settings = createSettingsStore(kv);
  const profile = createProfileStore(kv);

  nativeTheme.themeSource = settings.get().theme ?? 'system';
  if (process.platform === 'darwin' && !app.isPackaged) app.dock?.setIcon(path.join(APP_ROOT, 'build', 'icon.png'));

  // Present as plain Chrome: some sites (Google sign-in among them) turn away "Electron".
  app.userAgentFallback = plainChromeUserAgent(app.userAgentFallback);
  // Jape's own interface never needs camera, microphone, location or the like: refuse everything
  // except copying to the clipboard and fullscreen (web pages get their own rules per session).
  const UI_PERMISSIONS = new Set(['clipboard-sanitized-write', 'fullscreen']);
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => callback(UI_PERMISSIONS.has(permission)));
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => UI_PERMISSIONS.has(permission));
  session.defaultSession.setDevicePermissionHandler(() => false);

  // Web pages never share Jape's own UI session. Each identity and private window gets its own;
  // these hooks set every one of them up the same way.
  const sessions = createWebSessions();
  const downloads = createDownloadManager({
    downloadsDir: () => app.getPath('downloads'),
    ui,
    settings,
    kv,
    window: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null),
    dock: process.platform === 'darwin' ? app.dock ?? null : null,
    notify: !HIDDEN, // the smoke test never puts anything on screen
    sessionFor: (partition) => (isAllowedPartition(partition) && !isPrivatePartition(partition) ? sessions.get(partition) : sessions.default()),
    sessionAlive: (ses) => sessions.all().includes(ses),
    partitionUsable: (partition) => {
      const id = identityIdOf(partition);
      return !id || createIdentitiesStore(kv).list().some((i) => i.id === id);
    },
    focus: () => {
      if (!mainWindow) return;
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    },
  });
  const adblock = createAdblock({
    sessions: () => sessions.all(),
    cachePath: path.join(userData, 'adblock-engine.bin'),
    onBlocked: (id) => ui()?.send('blocked', id),
  });
  sessions.onSession((ses, info) => {
    ses.setUserAgent(app.userAgentFallback);
    ses.on('will-download', (_e, item) => downloads.track(item, { session: ses, partition: info.partition, private: info.isPrivate }));
    adblock.addSession(ses);
  });
  const requestHeaders = createRequestHeaders(sessions);
  const webSession = sessions.default();
  adblock.setEnabled(settings.get().adblock);

  installWebHardening({
    sessions,
    mainWindow: () => mainWindow,
    onPageContextMenu: (contents, params) => showPageMenu(contents, params, () => mainWindow),
  });

  const ipc = createUiIpc(ui);
  const bookmarks = createBookmarksStore(db);
  const history = createHistoryStore(db);
  const siteTime = createSiteTimeStore(db);
  registerIpc({
    ipc,
    ui,
    webSession,
    settings,
    profile,
    bookmarks,
    history,
    siteTime,
    notes: createNotesStore(db),
    session: createSessionStore(kv),
    google: createGoogleSignIn(webSession, () => mainWindow, requestHeaders),
    downloads,
    adblock,
  });

  registerDeveloperIpc(ipc, { kv });
  registerBusinessIpc(ipc, { db, parentWindow: () => mainWindow });
  registerAiIpc(ipc, { kv, ui });
  registerPasswordsIpc(ipc, { kv, sessions, ui, bookmarks, history });
  const sitePermissions = registerSitePermissions(ipc, { kv, sessions, ui });
  registerIdentityIpc(ipc, { kv, sessions, onDelete: (partition) => sitePermissions?.dropPartition(partition) });
  defaultBrowser.registerIpc(ipc);
  registerToolsIpc(ipc, { sessions, ui });
  registerFocusIpc(ipc, { kv, sessions, ui });
  registerPanelsIpc(ipc, { kv });
  registerNavigationGuard(ipc, { kv, sessions, settings, ui });
  registerPrivacy(ipc, { kv, sessions, settings, requestHeaders, history, siteTime });
  registerPerformance(ipc, { sessions, ui });
  registerScreenShare(ipc, { sessions, ui });
  registerSearchShortcuts(ipc, { kv });

  buildAppMenu((command) => ui()?.send('command', command));

  const openWindow = () => {
    mainWindow = createMainWindow({
      appRoot: APP_ROOT,
      preload: path.join(__dirname, 'preload.js'),
      settings: settings.get(),
      signedIn: !!profile.get(),
      show: !HIDDEN,
    });
    mainWindow.on('closed', () => (mainWindow = null));
    mainWindow.webContents.once('did-finish-load', () => defaultBrowser.uiReady());
    return mainWindow;
  };
  const win = openWindow();

  if (SMOKE) {
    const code = await runSmokeTest(win);
    app.exit(code);
    return;
  }
  if (DEMO_SHOTS) {
    const code = await runDemoShots(win, DEMO_SHOTS, { history, siteTime });
    app.exit(code);
    return;
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) openWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
