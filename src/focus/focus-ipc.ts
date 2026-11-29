import { app, Notification, webContents as allWebContents, type WebContents } from 'electron';
import type { UiIpc } from '../core/ui-ipc';
import type { KeyValueStore } from '../database/kv';
import type { WebSessions } from '../browser/web-sessions';
import { blockedEntryFor, formatMinutes, minutesLeftLabel, remainingMs } from './focus-logic';
import { blockPageUrl, isBlockPageUrl } from './block-page';
import { createFocusStore, type EndedSession } from './focus-store';

/**
 * Main-process side of Focus sessions (channels focus:*).
 *
 * While a session runs, every web page in every web session (identities, private windows, Peek,
 * Web panels) that starts loading a blocked site is replaced with a local block page. Pages that
 * were blocked go back to where they were headed when the session ends. The session is saved in
 * kv, so it keeps going across restarts and ends on time.
 */
export function registerFocusIpc(ipc: UiIpc, deps: { kv: KeyValueStore; sessions: WebSessions; ui: () => WebContents | null }): void {
  const store = createFocusStore(deps.kv);
  /** webContents id → the URL a page was trying to open when it was blocked. */
  const blocked = new Map<number, string>();
  const guarded = new WeakSet<WebContents>();
  let endTimer: NodeJS.Timeout | null = null;
  let watchdog: NodeJS.Timeout | null = null;
  let lastNotification: Notification | null = null; // kept so it isn't garbage-collected while showing

  const broadcast = () => deps.ui()?.send('focus:changed', store.state());

  const isWebPage = (contents: WebContents) =>
    !contents.isDestroyed() && contents.getType() === 'webview' && deps.sessions.isWebSession(contents.session);

  function block(contents: WebContents, url: string, entry: string): void {
    const session = store.current();
    if (!session) return;
    blocked.set(contents.id, url);
    const page = blockPageUrl({ host: entry, minutesLeft: minutesLeftLabel(remainingMs(session, Date.now())) });
    // Replace the navigation once Chromium has finished starting it (loading from inside the
    // navigation event itself can be ignored). The blocked page never gets to commit.
    setImmediate(() => {
      if (contents.isDestroyed() || !store.current()) return;
      contents.loadURL(page).catch(() => {}); // ERR_ABORTED if the user navigates again first
    });
  }

  function check(contents: WebContents, url: string, isMainFrame: boolean, isSameDocument: boolean): void {
    if (!isMainFrame || isSameDocument) return;
    const session = store.current();
    if (!session || !isWebPage(contents)) return;
    const entry = blockedEntryFor(url, session.blocklist);
    if (entry) block(contents, url, entry);
    else if (!isBlockPageUrl(url)) blocked.delete(contents.id);
  }

  function guard(contents: WebContents): void {
    if (guarded.has(contents) || contents.getType() !== 'webview') return;
    guarded.add(contents);
    contents.on('did-start-navigation', (d) => check(contents, d.url, d.isMainFrame, d.isSameDocument));
    contents.on('did-redirect-navigation', (d) => check(contents, d.url, d.isMainFrame, d.isSameDocument));
    const id = contents.id;
    contents.once('destroyed', () => blocked.delete(id));
  }

  /** Blocks pages that are already showing a blocked site when a session starts. */
  function sweepOpenPages(): void {
    const session = store.current();
    if (!session) return;
    for (const contents of allWebContents.getAllWebContents()) {
      guard(contents);
      if (!isWebPage(contents)) continue;
      const url = contents.getURL();
      const entry = blockedEntryFor(url, session.blocklist);
      if (entry) block(contents, url, entry);
    }
  }

  /** After a session: pages still on the block page continue to the site they were opening. */
  function releasePages(): void {
    for (const [id, url] of blocked) {
      const contents = allWebContents.fromId(id);
      if (contents && !contents.isDestroyed() && isBlockPageUrl(contents.getURL())) contents.loadURL(url).catch(() => {});
    }
    blocked.clear();
  }

  function schedule(): void {
    if (endTimer) clearTimeout(endTimer);
    if (watchdog) clearInterval(watchdog);
    endTimer = watchdog = null;
    const session = store.current();
    if (!session) return;
    endTimer = setTimeout(finishIfDue, remainingMs(session, Date.now()) + 250);
    // Timers stall while the computer sleeps; this catches a session that ended in the meantime.
    watchdog = setInterval(finishIfDue, 15_000);
  }

  function finished(ended: EndedSession | null): void {
    if (!ended) return;
    schedule();
    releasePages();
    broadcast();
    if (ended.completed && Notification.isSupported()) {
      lastNotification = new Notification({
        title: `Focus session complete · ${formatMinutes(ended.minutes)}`,
        body: 'Nice work. Blocked sites are available again.',
        silent: false,
      });
      lastNotification.show();
    }
  }

  function finishIfDue(): void {
    finished(store.expire());
  }

  // ---------- startup ----------
  store.restore(); // a session that ended while Jape was closed is recorded quietly
  app.on('web-contents-created', (_e, contents) => guard(contents));
  for (const contents of allWebContents.getAllWebContents()) guard(contents);
  schedule();

  // ---------- IPC ----------
  ipc.handle('focus:state', () => {
    finishIfDue();
    return store.state();
  });
  ipc.handle('focus:setBlocklist', (list: unknown) => {
    const clean = store.setBlocklist(list);
    broadcast();
    return clean;
  });
  ipc.handle('focus:start', (minutes: unknown, list: unknown) => {
    finishIfDue();
    store.start(minutes, list);
    schedule();
    sweepOpenPages();
    broadcast();
    return store.state();
  });
  ipc.handle('focus:extend', () => {
    store.extend();
    schedule();
    broadcast();
    return store.state();
  });
  ipc.handle('focus:end', () => {
    finishIfDue();
    const ended = store.end();
    schedule();
    releasePages();
    broadcast();
    return { state: store.state(), minutes: ended?.minutes ?? 0 };
  });
}
