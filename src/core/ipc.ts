import { nativeTheme, powerMonitor, type Session, type WebContents } from 'electron';
import type { UiIpc } from './ui-ipc';
import type { BookmarksStore } from '../bookmarks/bookmarks-store';
import type { HistoryStore } from '../history/history-store';
import type { SiteTimeStore } from '../history/site-time-store';
import type { NotesStore } from '../notes/notes-store';
import type { SessionStore } from '../tabs/session-store';
import type { SettingsStore } from '../settings/settings';
import { cleanProfile, type ProfileStore } from '../accounts/profile';
import type { createGoogleSignIn } from '../accounts/google-sign-in';
import type { createDownloadManager } from '../downloads/download-manager';
import type { createAdblock } from '../security/adblock';
import { showTabMenu } from '../browser/context-menus';

export interface IpcDeps {
  ipc: UiIpc;
  ui: () => WebContents | null;
  webSession: Session;
  settings: SettingsStore;
  profile: ProfileStore;
  bookmarks: BookmarksStore;
  history: HistoryStore;
  siteTime: SiteTimeStore;
  notes: NotesStore;
  session: SessionStore;
  google: ReturnType<typeof createGoogleSignIn>;
  downloads: ReturnType<typeof createDownloadManager>;
  adblock: ReturnType<typeof createAdblock>;
}

/**
 * Every call the UI can make (exposed as window.jape in preload.ts). Arguments are validated by
 * the stores, and calls from anything other than Jape's own UI window are ignored.
 */
export function registerIpc(d: IpcDeps): void {
  const { handle, listen } = d.ipc;

  handle('store:get', () => ({
    profile: d.profile.get(),
    bookmarks: d.bookmarks.list(),
    history: d.history.list(),
    notes: d.notes.all(),
    session: d.settings.get().clearOnExit ? null : d.session.get(), // "clear on exit" also means no tabs come back
    spaces: d.session.spaces(),
    settings: d.settings.get(),
    siteTimeToday: d.siteTime.today(),
  }));

  // ----- account -----
  handle('profile:set', (email: unknown) => {
    const profile = cleanProfile({ email, provider: 'email' });
    if (!profile) return { error: 'Please enter a valid email address.' };
    d.profile.set(profile);
    return { profile };
  });
  // Signing out of Jape also signs you out of Google in Jape, like Chrome does.
  handle('profile:clear', async () => {
    if (d.profile.get()?.provider === 'google') await d.google.clearCookies();
    d.profile.clear();
  });
  handle('google:current', () => d.google.currentAccount());
  handle('google:useCurrent', async () => {
    const account = await d.google.currentAccount();
    if (!account) return { error: 'Not signed in to Google.' };
    d.profile.set(account);
    return { profile: account };
  });
  handle('google:signIn', async () => {
    const result = await d.google.signIn();
    if ('profile' in result) d.profile.set(result.profile);
    return result;
  });

  // ----- bookmarks, history, notes, site time, tabs -----
  handle('bookmarks:add', (bookmark: unknown) => d.bookmarks.add(bookmark));
  handle('bookmarks:remove', (url: unknown) => d.bookmarks.remove(url));
  listen('history:visit', (visit: unknown) => d.history.visit(visit));
  handle('history:get', () => d.history.list());
  handle('history:remove', (visitedAt: unknown) => d.history.remove(visitedAt));
  handle('history:clear', async () => {
    d.history.clear();
    d.siteTime.clear();
    await d.webSession.clearCache();
    return [];
  });
  listen('notes:set', (host: unknown, text: unknown) => d.notes.set(host, text));
  // Time only counts while someone is actually using the computer.
  handle('time:tick', (host: unknown, seconds: unknown) =>
    powerMonitor.getSystemIdleTime() < 60 ? d.siteTime.tick(host, seconds) : d.siteTime.today(),
  );
  listen('session:save', (data: unknown) => d.session.save(data));
  handle('spaces:save', (data: unknown) => d.session.saveSpaces(data));
  listen('tab:menu', (tab: unknown) => {
    const ui = d.ui();
    if (ui) showTabMenu(ui, tab);
  });

  // ----- settings & downloads -----
  handle('settings:set', (patch: unknown) => {
    const { settings, changed } = d.settings.update(patch);
    if (changed.includes('theme')) nativeTheme.themeSource = settings.theme ?? 'system'; // sites with prefers-color-scheme follow along
    if (changed.includes('adblock')) d.adblock.setEnabled(settings.adblock);
    return settings;
  });
  handle('download:action', (id: unknown, action: unknown) => d.downloads.action(id, action));
  handle('download:list', () => d.downloads.list());
  handle('download:clear', () => d.downloads.clear());
  handle('download:openFolder', () => d.downloads.openFolder());
  handle('download:icon', (id: unknown) => d.downloads.icon(id));
  listen('download:drag', (id: unknown) => void d.downloads.drag(id));
}
