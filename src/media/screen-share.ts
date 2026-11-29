import { randomUUID } from 'node:crypto';
import {
  BrowserWindow,
  app,
  desktopCapturer,
  shell,
  systemPreferences,
  webContents as allWebContents,
  type DesktopCapturerSource,
  type DisplayMediaRequestHandlerHandlerRequest,
  type Session,
  type Streams,
  type WebContents,
} from 'electron';
import type { UiIpc } from '../core/ui-ipc';
import type { WebSessions } from '../browser/web-sessions';
import { createPickQueue, filterSources, webOriginOf, type PickQueue, type PickSource, type RawSource, type ScreenAccess } from './screen-share-logic';

/**
 * Screen sharing for web pages (channels media:*).
 *
 * Electron refuses getDisplayMedia() unless the session has a display-media handler. Every web
 * session gets one here. Jape's site permissions (security/permissions.ts) still decide first —
 * "display-capture" is asked about there; only once that is allowed does Chromium call this
 * handler, which lists screens and windows (never Jape's own) and lets the user pick one in
 * Jape's UI (media:pickRequest → media:pick). Nothing is shared unless the user picks a source.
 */
export function registerScreenShare(ipc: UiIpc, deps: { sessions: WebSessions; ui: () => WebContents | null }): void {
  const share = createScreenShare({
    sessions: deps.sessions,
    ui: deps.ui,
    capturer: {
      getSources: (opts) => desktopCapturer.getSources(opts),
      ownWindowIds: () =>
        BrowserWindow.getAllWindows()
          .filter((w) => !w.isDestroyed())
          .map((w) => {
            try {
              return w.getMediaSourceId();
            } catch {
              return '';
            }
          }),
      screenAccess: () => (process.platform === 'darwin' ? (systemPreferences.getMediaAccessStatus('screen') as ScreenAccess) : 'granted'),
      openScreenSettings: () => shell.openExternal(SCREEN_SETTINGS_URL),
    },
    fromFrame: (frame) => allWebContents.fromFrame(frame) ?? null,
    appName: () => (app.isPackaged ? app.getName() : 'Electron'),
    platform: process.platform,
  });
  share.registerIpc(ipc);
  deps.sessions.onSession((ses, info) => share.installOnSession(ses, info));
}

export const SCREEN_SETTINGS_URL = 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture';
const THUMB = { width: 320, height: 200 };

export interface Capturer {
  getSources(opts: { types: ('screen' | 'window')[]; thumbnailSize: { width: number; height: number }; fetchWindowIcons: boolean }): Promise<DesktopCapturerSource[]>;
  ownWindowIds(): string[];
  screenAccess(): ScreenAccess;
  openScreenSettings(): Promise<void>;
}

type Frame = NonNullable<DisplayMediaRequestHandlerHandlerRequest['frame']>;

function safeUrl(wc: WebContents): string {
  try {
    return wc.isDestroyed() ? '' : wc.getURL();
  } catch {
    return '';
  }
}

/** desktopCapturer's images as data URLs (JPEG thumbnails keep the IPC message small). */
export function toRawSource(s: DesktopCapturerSource): RawSource {
  let thumbnail: string | null = null;
  try {
    if (s.thumbnail && !s.thumbnail.isEmpty()) thumbnail = `data:image/jpeg;base64,${s.thumbnail.toJPEG(75).toString('base64')}`;
  } catch {
    thumbnail = null;
  }
  let appIcon: string | null = null;
  try {
    if (s.appIcon && !s.appIcon.isEmpty()) appIcon = s.appIcon.resize({ width: 32, height: 32, quality: 'best' }).toDataURL();
  } catch {
    appIcon = null;
  }
  return { id: s.id, name: s.name, thumbnail, appIcon };
}

/** The pieces, reachable without real windows so they can be tested. */
export function createScreenShare(deps: {
  sessions: WebSessions;
  ui: () => WebContents | null;
  capturer: Capturer;
  fromFrame: (frame: Frame) => WebContents | null;
  appName: () => string;
  platform: string;
  newId?: () => string;
  timeoutMs?: number;
}) {
  const send = (channel: string, payload: unknown): boolean => {
    const ui = deps.ui();
    if (!ui || ui.isDestroyed()) return false;
    ui.send(channel, payload);
    return true;
  };
  const queue: PickQueue = createPickQueue({ send, newId: deps.newId ?? randomUUID, timeoutMs: deps.timeoutMs });
  const watched = new WeakSet<WebContents>();
  const loads = new Map<string, number>(); // request id → load generation (a newer refresh wins)

  function watch(wc: WebContents) {
    if (watched.has(wc)) return;
    watched.add(wc);
    const id = wc.id;
    // A picker belongs to the page that asked: it goes away when the tab navigates or closes.
    wc.on('did-start-navigation', (details: { isMainFrame?: boolean; isSameDocument?: boolean }) => {
      if (details?.isMainFrame && !details.isSameDocument) queue.cancelFor(id);
    });
    wc.once('destroyed', () => queue.cancelFor(id));
  }

  function access(): ScreenAccess {
    try {
      return deps.capturer.screenAccess();
    } catch {
      return 'unknown';
    }
  }

  /** Collects screens and windows for a waiting request and sends them to the picker. */
  async function load(id: string): Promise<void> {
    const gen = (loads.get(id) ?? 0) + 1;
    loads.set(id, gen);
    const before = access();
    if (!queue.update(id, { loading: true, error: undefined, screenAccess: before })) return;
    // Without the macOS permission the system only hands out the wallpaper and Jape's own windows:
    // don't pretend; the picker explains how to turn it on.
    if (before === 'denied' || before === 'restricted') {
      queue.update(id, { loading: false, sources: [], screenAccess: before });
      return;
    }
    let sources: PickSource[] = [];
    let error: string | undefined;
    try {
      // 'not-determined' on macOS: this call makes the system ask the user.
      const raw = await deps.capturer.getSources({ types: ['screen', 'window'], thumbnailSize: THUMB, fetchWindowIcons: true });
      sources = filterSources(raw.map(toRawSource), deps.capturer.ownWindowIds());
    } catch (err) {
      error = err instanceof Error && err.message ? `Couldn’t list your screens and windows: ${err.message}` : 'Couldn’t list your screens and windows.';
    }
    if (loads.get(id) !== gen) return; // a newer refresh is on its way
    const after = access();
    queue.update(id, { loading: false, sources: after === 'granted' ? sources : [], screenAccess: after, error });
  }

  async function handleRequest(request: DisplayMediaRequestHandlerHandlerRequest, callback: (streams: Streams | null) => void, info: { isPrivate: boolean }): Promise<void> {
    let replied = false;
    const reply = (streams: Streams | null) => {
      if (replied) return;
      replied = true;
      try {
        callback(streams);
      } catch {
        // the frame is gone
      }
    };
    // null refuses the request (the page's getDisplayMedia() rejects). Electron also refuses on {},
    // but throws a TypeError doing so.
    const deny = () => reply(null);
    try {
      const frame = request.frame;
      if (!frame || frame.isDestroyed()) return deny();
      const wc = deps.fromFrame(frame);
      // Only tabs (webviews) in Jape's web sessions; never Jape's UI or another kind of window.
      if (!wc || wc.isDestroyed() || wc.getType() !== 'webview' || !deps.sessions.isWebSession(wc.session)) return deny();
      const origin = webOriginOf(safeUrl(wc));
      const requesting = webOriginOf(request.securityOrigin) ?? webOriginOf(frame.origin);
      if (!origin || !requesting) return deny();
      if (!request.videoRequested) return deny(); // Jape only shares screens and windows (video)
      if (!deps.ui()) return deny();

      watch(wc);
      const { id, result } = queue.request({
        origin,
        ...(requesting !== origin ? { embeddedOrigin: requesting } : {}),
        wcId: wc.id,
        isPrivate: info.isPrivate,
        error: undefined,
        screenAccess: access(),
        appName: deps.appName(),
        platform: deps.platform,
        audioRequested: !!request.audioRequested,
      });
      void load(id);
      const { source } = await result;
      loads.delete(id);
      // Grant only to the same page, still on the same site, while the frame is still there.
      if (!source || wc.isDestroyed() || frame.isDestroyed() || webOriginOf(safeUrl(wc)) !== origin) return deny();
      reply({ video: { id: source.id, name: source.name } });
    } catch {
      deny();
    }
  }

  function installOnSession(ses: Session, info: { partition: string; isPrivate: boolean }) {
    ses.setDisplayMediaRequestHandler((request, callback) => {
      void handleRequest(request, callback, info);
    });
  }

  function registerIpc(ipc: UiIpc) {
    ipc.handle('media:pick', (id: unknown, sourceId: unknown) => queue.answer(id, sourceId));
    ipc.handle('media:pending', () => queue.pending());
    /** Lists sources again (new windows, or after turning on Screen Recording). */
    ipc.handle('media:refresh', async (id: unknown) => {
      if (!queue.get(id)) return false;
      await load(id as string);
      return true;
    });
    ipc.handle('media:openScreenSettings', async () => {
      if (deps.platform !== 'darwin') return false;
      await deps.capturer.openScreenSettings();
      return true;
    });
  }

  return { installOnSession, registerIpc, handleRequest, queue, load };
}
