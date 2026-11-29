// Main-process end of the webview preload (webview-preload.ts). These messages come from web pages,
// so they're handled with ipcMain directly (not the UI-only helper) and trusted as little as
// possible:
//  - the origin always comes from the sending frame, never from the message;
//  - only Jape's non-private web sessions, only top-level frames, only https (or local http);
//  - payloads are validated; passwords are only ever sent back to a page for its own exact origin.

import { ipcMain, webContents as allWebContents, type IpcMainEvent, type IpcMainInvokeEvent, type Session, type WebContents } from 'electron';
import type { WebSessions } from '../browser/web-sessions';
import { pageOrigin } from './origin';
import { createSubmissionTracker, type Submission } from './submissions';
import { LIMITS, type SavedLogin, type Vault } from './vault';

export const PAGE_CHANNELS = { form: 'jape-pw:form', submit: 'jape-pw:submit', gone: 'jape-pw:gone', fill: 'jape-pw:fill' } as const;

export function installPageBridge(deps: {
  sessions: WebSessions;
  isPrivate: (ses: Session) => boolean;
  vault: Vault;
  /** A page logged in with credentials that aren't saved yet (or changed). */
  onLogin: (submission: Submission) => void | Promise<void>;
  /** Several saved logins exist for a page; the most recently used one was filled. */
  onFilledOneOfMany: (origin: string, username: string, count: number) => void;
}) {
  const tracker = createSubmissionTracker({
    onLogin: (_key, s) => {
      void (async () => deps.onLogin(s))().catch((err) => {
        console.error('[passwords] could not handle a login', err instanceof Error ? err.message : err);
      });
    },
  });
  const watched = new WeakSet<WebContents>();
  /** When each page last showed a login form, to pick the tab for "Fill on page". */
  const formSeenAt = new Map<number, number>();

  function senderOrigin(e: IpcMainEvent | IpcMainInvokeEvent): string | null {
    const contents = e.sender;
    if (contents.isDestroyed() || !deps.sessions.isWebSession(contents.session) || deps.isPrivate(contents.session)) return null;
    const frame = e.senderFrame;
    const main = contents.mainFrame;
    const isMainFrame = !!frame && frame.parent === null && frame.processId === main.processId && frame.routingId === main.routingId;
    return frame ? pageOrigin({ origin: frame.origin, url: frame.url, isMainFrame }) : null;
  }

  function watch(contents: WebContents): void {
    if (watched.has(contents)) return;
    watched.add(contents);
    const id = contents.id;
    contents.on('did-navigate', () => {
      tracker.navigated(id);
      formSeenAt.delete(id); // the new page reports its own form, if it has one
    });
    contents.once('destroyed', () => {
      tracker.forget(id);
      formSeenAt.delete(id);
    });
  }

  // A page shows a login form: answer with the login to fill, if one is saved for this origin.
  ipcMain.handle(PAGE_CHANNELS.form, async (e) => {
    const origin = senderOrigin(e);
    if (!origin) return null;
    watch(e.sender);
    tracker.formSeen(e.sender.id, origin);
    formSeenAt.set(e.sender.id, Date.now());
    if (!(await deps.vault.available())) return null;
    const matches = await deps.vault.forOrigin(origin);
    if (matches.length === 0) return null;
    const best = matches[0];
    if (matches.length > 1) deps.onFilledOneOfMany(origin, best.username, matches.length);
    return { origin, username: best.username, password: best.password };
  });

  ipcMain.on(PAGE_CHANNELS.submit, (e, payload: unknown) => {
    const origin = senderOrigin(e);
    if (!origin) return;
    const p = (payload ?? {}) as Record<string, unknown>;
    const { username, password } = p;
    if (typeof username !== 'string' || typeof password !== 'string') return;
    if (!password || password.length > LIMITS.password || username.length > LIMITS.username) return;
    if (/[\u0000\r\n]/.test(password) || /[\u0000-\u001f\u007f]/.test(username)) return;
    watch(e.sender);
    tracker.submitted(e.sender.id, { origin, username, password });
  });

  ipcMain.on(PAGE_CHANNELS.gone, (e) => {
    if (senderOrigin(e)) tracker.formGone(e.sender.id);
  });

  return {
    /**
     * Fills a saved login into the open page of its origin that most recently showed a login form.
     * Returns false when no such page is open.
     */
    fillOnPage(login: SavedLogin): boolean {
      const candidates = allWebContents
        .getAllWebContents()
        .filter(
          (c) =>
            !c.isDestroyed() &&
            formSeenAt.has(c.id) &&
            deps.sessions.isWebSession(c.session) &&
            !deps.isPrivate(c.session) &&
            pageOrigin({ origin: c.mainFrame.origin, url: c.mainFrame.url, isMainFrame: true }) === login.origin,
        )
        .sort((a, b) => (formSeenAt.get(b.id) ?? 0) - (formSeenAt.get(a.id) ?? 0));
      const target = candidates[0];
      if (!target) return false;
      target.mainFrame.send(PAGE_CHANNELS.fill, { origin: login.origin, username: login.username, password: login.password });
      return true;
    },
  };
}
export type PageBridge = ReturnType<typeof installPageBridge>;
