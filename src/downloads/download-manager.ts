import { app, clipboard, net, Notification, shell, type BrowserWindow, type DownloadItem, type NativeImage, type Session, type WebContents } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { SettingsStore } from '../settings/settings';
import type { KeyValueStore } from '../database/kv';
import { createUiIpc } from '../core/ui-ipc';
import { assessDownload, type DownloadWarningInfo } from '../security/download-risk';
import { noteDownloadWarned } from '../security/download-events';
import { quarantineFile } from '../security/download-quarantine';
import { createDownloadHistory, type DownloadRecord } from './download-history';
import { aggregate, createSpeedMeter, failureReason, timeLeft, type SpeedMeter } from './download-stats';

/** What the downloads panel gets for each download (on 'download', and from download:list). */
export interface DownloadUpdate extends DownloadRecord {
  /** Paused by the user (or held for a decision). */
  paused: boolean;
  /** Pause/Resume can work on it right now. */
  canResume: boolean;
  /** Smoothed bytes per second while downloading, else 0. */
  speed: number;
  /** Seconds left, or null when unknown. */
  eta: number | null;
  /** Held (paused) until the user answers the "keep or discard?" warning. */
  awaitingDecision?: boolean;
  /** Finished, but the file is no longer where it was saved. */
  deleted?: boolean;
  /** From a private tab: listed while Jape runs, never saved. */
  private?: boolean;
  /** Still attached to a Chromium download in this launch (so it can pause, resume or cancel). */
  live: boolean;
}

export type DownloadDecision = 'keep' | 'discard';
export type DownloadAction = 'open' | 'show' | 'cancel' | 'pause' | 'resume' | 'retry' | 'copy' | 'remove';

/** Where a download came from: its web session, so Retry uses the same logins. */
export interface DownloadOrigin {
  session?: Session;
  partition?: string;
  private?: boolean;
}

/** Picks "name.ext", then "name (1).ext", … — the first one not already on disk. */
export function uniquePath(dir: string, filename: string, exists: (p: string) => boolean = fs.existsSync): string {
  const { name, ext } = path.parse(filename || 'download');
  let candidate = path.join(dir, `${name}${ext}`);
  for (let n = 1; exists(candidate); n++) candidate = path.join(dir, `${name} (${n})${ext}`);
  return candidate;
}

/** The host a download comes from: the link that started it (blob: URLs count as their page's origin). */
export function downloadHost(item: Pick<DownloadItem, 'getURL'> & { getURLChain?: () => string[] }): string {
  const url = item.getURLChain?.()[0] || item.getURL();
  try {
    const origin = new URL(url).origin;
    return origin === 'null' ? '' : new URL(origin).hostname;
  } catch {
    return '';
  }
}

const firstUrl = (item: Pick<DownloadItem, 'getURL'> & { getURLChain?: () => string[] }) => item.getURLChain?.()[0] || item.getURL();
const retryable = (url: string) => /^https?:\/\//i.test(url);
/** Progress is sent to the UI at most this often per download (state changes go at once). */
const REPORT_EVERY_MS = 250;
/** In memory, finished downloads beyond this many are dropped (the saved history keeps 200). */
const MEMORY_LIMIT = 500;

interface Rec {
  entry: DownloadRecord & { private?: boolean; deleted?: boolean };
  item?: DownloadItem;
  /** Chromium said 'done': the item can't pause, resume or cancel any more. */
  done?: boolean;
  session?: Session;
  meter: SpeedMeter;
  lastSent: number;
  lastShape: string;
  timer?: ReturnType<typeof setTimeout>;
}

/**
 * Saves downloads straight to the Downloads folder, like Chrome, and reports progress to the UI.
 *
 * Apps, installers, scripts and other files that can run code (see security/download-risk.ts) are
 * paused as soon as they start, while Downloads warnings are on, and stay paused until the user
 * answers the warning (sec:downloadDecision): Keep resumes them, Discard cancels them (Chromium
 * deletes the partial file). Nothing resumes on its own — not even Resume or Retry in the panel.
 * Finished downloads get macOS's quarantine attribute so Gatekeeper checks apps when they're first
 * opened.
 *
 * Also: pause/resume/retry, a history of the last 200 downloads that survives restarts (never
 * private ones), the Dock badge and progress bar, and a notification when a download finishes
 * while Jape is in the background.
 */
export function createDownloadManager(opts: {
  downloadsDir: () => string;
  ui: () => WebContents | null;
  settings?: SettingsStore;
  /** Marks a finished file for Gatekeeper (replaced in tests). */
  quarantine?: (file: string) => void;
  /** Where the history is kept; without it nothing is remembered between launches. */
  kv?: KeyValueStore;
  /** The browser window: its focus decides on notifications, and it carries the progress bar. */
  window?: () => BrowserWindow | null;
  /** macOS Dock (app.dock): shows how many downloads are going. */
  dock?: { setBadge(text: string): void } | null;
  /** System notifications when a download finishes while Jape isn't focused. */
  notify?: boolean;
  /** The web session for a remembered download's partition (for Retry after a restart). */
  sessionFor?: (partition: string) => Session | null;
  /** False once a private session has ended: its downloads can't be retried. */
  sessionAlive?: (ses: Session) => boolean;
  /** False when the identity a download came from has been deleted (its data is wiped; don't recreate it). */
  partitionUsable?: (partition: string) => boolean;
  /** Brings Jape to the front (a click on a "download failed" notification). */
  focus?: () => void;
  // Replaced in tests.
  now?: () => number;
  exists?: (file: string) => boolean;
  fileIcon?: (file: string) => Promise<NativeImage>;
  environment?: { online(): boolean; writable(dir: string): boolean; freeBytes(dir: string): number | null };
}) {
  const recs = new Map<number, Rec>();
  /** Downloads waiting for "keep or discard?", by id. */
  const held = new Map<number, DownloadWarningInfo>();
  const quarantine = opts.quarantine ?? ((file: string) => quarantineFile(file));
  const now = opts.now ?? Date.now;
  const exists = opts.exists ?? fs.existsSync;
  const history = createDownloadHistory(opts.kv);
  const env = opts.environment ?? {
    online: () => net.isOnline(),
    writable: (dir: string) => {
      try {
        fs.accessSync(dir, fs.constants.W_OK);
        return true;
      } catch {
        return false;
      }
    },
    freeBytes: (dir: string) => {
      try {
        const s = fs.statfsSync(dir);
        return s.bavail * s.bsize;
      } catch {
        return null;
      }
    },
  };
  /** Retries asked for, waiting for Chromium's will-download (matched by session and URL). */
  const retries: { id: number; url: string; session: Session; at: number }[] = [];
  const notifications = new Set<Notification>(); // kept referenced until clicked or closed
  const icons = new Map<string, string>();
  let seq = 0;

  for (const entry of history.load()) {
    recs.set(entry.id, { entry, meter: createSpeedMeter(), lastSent: 0, lastShape: '' });
    seq = Math.max(seq, entry.id);
  }

  const send = (channel: string, payload: unknown) => opts.ui()?.send(channel, payload);

  // ---------- what the UI sees ----------

  function view(rec: Rec): DownloadUpdate {
    const { entry, item } = rec;
    const id = entry.id;
    const live = !!item && !rec.done && (entry.state === 'progressing' || entry.state === 'interrupted');
    const paused = live && entry.state === 'progressing' && item!.isPaused();
    const speed = live && entry.state === 'progressing' && !paused ? Math.max(0, Math.round(rec.meter.speed)) : 0;
    return {
      ...entry,
      paused,
      canResume: live && !held.has(id) && (paused || entry.state === 'interrupted') && !!item!.canResume?.(),
      speed,
      eta: speed ? timeLeft(entry.received, entry.total, speed) : null,
      live,
      ...(held.has(id) ? { awaitingDecision: true } : {}),
    };
  }

  const shapeOf = (v: DownloadUpdate) => `${v.state}|${v.paused}|${!!v.awaitingDecision}|${!!v.deleted}|${v.canResume}|${v.error ?? ''}`;

  function report(rec: Rec, force = false): void {
    const v = view(rec);
    const shape = shapeOf(v);
    const t = now();
    if (!force && shape === rec.lastShape && t - rec.lastSent < REPORT_EVERY_MS) {
      // Throttled: make sure the latest numbers still arrive.
      rec.timer ??= setTimeout(() => {
        rec.timer = undefined;
        if (recs.get(rec.entry.id) === rec) report(rec, true);
      }, REPORT_EVERY_MS);
      return;
    }
    if (rec.timer) clearTimeout(rec.timer);
    rec.timer = undefined;
    rec.lastSent = t;
    rec.lastShape = shape;
    send('download', v);
    updateDock();
  }

  // ---------- Dock badge + progress bar ----------

  let shownBadge = '';
  let shownProgress = -1;
  function updateDock(): void {
    const { active, progress } = aggregate([...recs.values()].map((r) => r.entry));
    const badge = active ? String(active) : '';
    if (badge !== shownBadge) {
      shownBadge = badge;
      try {
        opts.dock?.setBadge(badge);
      } catch {
        // no Dock (e.g. not macOS)
      }
    }
    const rounded = progress > 1 || progress < 0 ? progress : Math.round(progress * 100) / 100;
    if (rounded !== shownProgress) {
      shownProgress = rounded;
      const win = opts.window?.();
      if (win && !win.isDestroyed()) win.setProgressBar(rounded);
    }
  }

  // ---------- history ----------

  function persist(): void {
    history.save([...recs.values()].filter((r) => !r.entry.private).map((r) => saved(r.entry)));
  }
  function saved(e: Rec['entry']): DownloadRecord {
    const { private: _p, deleted: _d, ...rest } = e;
    return rest;
  }

  function pruneMemory(): void {
    if (recs.size <= MEMORY_LIMIT) return;
    const finished = [...recs.values()].filter((r) => r.entry.state !== 'progressing' && !held.has(r.entry.id)).sort((a, b) => a.entry.id - b.entry.id);
    for (const r of finished.slice(0, recs.size - MEMORY_LIMIT)) recs.delete(r.entry.id);
  }

  function checkFile(rec: Rec): boolean {
    if (rec.entry.state !== 'completed') return false;
    const there = !!rec.entry.path && exists(rec.entry.path);
    if (!there !== !!rec.entry.deleted) {
      if (there) delete rec.entry.deleted;
      else rec.entry.deleted = true;
      report(rec, true);
    }
    return there;
  }

  function reason(entry: DownloadRecord): string {
    const dir = path.dirname(entry.path || opts.downloadsDir());
    return failureReason({ online: env.online(), writable: env.writable(dir), freeBytes: env.freeBytes(dir), received: entry.received, total: entry.total });
  }

  // ---------- notifications ----------

  function notifyDone(rec: Rec): void {
    if (!opts.notify || held.has(rec.entry.id) || !Notification.isSupported()) return;
    const win = opts.window?.();
    if (win && !win.isDestroyed() && win.isFocused()) return;
    const { entry } = rec;
    if (entry.state !== 'completed' && entry.state !== 'interrupted') return;
    const done = entry.state === 'completed';
    const n = new Notification({
      title: done ? 'Download complete' : 'Download failed',
      // Notification Center keeps these: never name a file from a private tab there.
      body: entry.private ? 'From a private tab' : done ? entry.filename : `${entry.filename} — ${entry.error ?? 'Network error'}`,
      silent: !done,
    });
    notifications.add(n);
    const forget = () => notifications.delete(n);
    n.on('click', () => {
      forget();
      if (done && exists(entry.path)) shell.showItemInFolder(entry.path);
      else {
        opts.focus?.();
        send('download:show', entry.id);
      }
    });
    n.on('close', forget);
    n.show();
  }

  // ---------- tracking ----------

  function release(id: number, outcome: string): void {
    if (!held.delete(id)) return;
    send('sec:downloadWarningDone', { id, outcome });
  }

  function track(item: DownloadItem, origin: DownloadOrigin = {}): void {
    const url = firstUrl(item);
    // A retry comes back through will-download: it takes the place of the entry it retries.
    const r = retries.findIndex((x) => x.url === url && (!origin.session || x.session === origin.session) && now() - x.at < 60_000);
    const id = r >= 0 ? retries.splice(r, 1)[0].id : ++seq;
    const old = recs.get(id);
    if (old?.timer) clearTimeout(old.timer);

    item.setSavePath(uniquePath(opts.downloadsDir(), item.getFilename()));
    const filename = path.basename(item.getSavePath());

    const warn = opts.settings?.get().downloadWarnings ?? true;
    const risk = warn ? assessDownload(item.getFilename(), item.getMimeType()) : null;
    if (risk) {
      item.pause(); // right after the save path is set, before (almost) any data arrives
      held.set(id, { id, filename, host: downloadHost(item), size: Math.max(0, item.getTotalBytes() || 0), kind: risk.kind, reason: risk.reason });
    }

    const rec: Rec = {
      entry: {
        id,
        filename,
        url,
        path: item.getSavePath(),
        host: downloadHost(item),
        partition: origin.partition ?? '',
        received: item.getReceivedBytes(),
        total: Math.max(0, item.getTotalBytes() || 0),
        state: 'progressing',
        startedAt: now(),
        finishedAt: null,
        ...(origin.private ? { private: true } : {}),
      },
      item,
      session: origin.session,
      meter: createSpeedMeter(),
      lastSent: 0,
      lastShape: '',
    };
    recs.set(id, rec);
    const { entry } = rec;

    item.on('updated', () => {
      // Chromium can ignore a pause issued before the download has really started: hold it again.
      if (held.has(id) && item.getState() === 'progressing' && !item.isPaused()) item.pause();
      if (recs.get(id) !== rec) return;
      entry.received = item.getReceivedBytes();
      entry.total = Math.max(0, item.getTotalBytes() || 0);
      entry.state = item.getState();
      if (entry.state === 'progressing' && !item.isPaused()) rec.meter.sample(entry.received, now());
      else rec.meter.reset();
      if (entry.state === 'interrupted') entry.error ??= reason(entry); // Chromium may still resume it
      else delete entry.error;
      report(rec);
    });
    item.once('done', (_e, state) => {
      if (state === 'completed') quarantine(item.getSavePath());
      // A held download can only finish if it was tiny and beat the pause; it still waits for an
      // answer (Discard then moves it to the Trash). Anything else ends the question.
      if (state !== 'completed') release(id, state);
      rec.done = true;
      if (recs.get(id) !== rec) return;
      entry.state = state;
      entry.received = item.getReceivedBytes();
      entry.total = Math.max(0, item.getTotalBytes() || 0) || (state === 'completed' ? entry.received : 0);
      entry.finishedAt = now();
      rec.meter.reset();
      if (state === 'interrupted') entry.error ??= reason(entry);
      else delete entry.error;
      persist();
      report(rec, true);
      notifyDone(rec);
      pruneMemory();
    });
    persist(); // so a crash or quit mid-download is remembered as "didn't finish"
    report(rec, true);
    if (risk) {
      noteDownloadWarned();
      send('sec:downloadWarning', held.get(id));
    }
  }

  // ---------- the user's answers ----------

  /** The user's answer to a download warning. */
  function decide(rawId: unknown, decision: unknown): { ok: boolean } {
    const id = Number(rawId);
    const rec = recs.get(id);
    const item = rec?.item;
    if (!rec || !item || !held.has(id) || (decision !== 'keep' && decision !== 'discard')) return { ok: false };
    const state = item.getState();
    release(id, decision);
    if (decision === 'keep') {
      if (state === 'progressing') item.resume();
      report(rec, true);
    } else {
      rec.entry.discarded = true;
      if (state === 'progressing') {
        item.cancel(); // Chromium removes the partial file; 'done' reports "cancelled"
      } else if (state === 'completed') {
        shell.trashItem(item.getSavePath()).catch(() => {});
        rec.entry.state = 'cancelled';
        persist();
        report(rec, true);
      }
    }
    return { ok: true };
  }

  function retry(rec: Rec): { ok: boolean; error?: string } {
    const { entry, item } = rec;
    // Interrupted but resumable: carry on where it stopped.
    if (item && !rec.done && entry.state === 'interrupted' && item.canResume?.()) {
      rec.meter.reset();
      item.resume();
      report(rec, true);
      return { ok: true };
    }
    const finished = entry.state === 'cancelled' || entry.state === 'interrupted' || (entry.state === 'completed' && !checkFile(rec));
    if (!finished) return { ok: false };
    if (!retryable(entry.url)) return { ok: false, error: 'This download can’t be retried. Download it again from the page.' };
    if (!entry.private && entry.partition && opts.partitionUsable && !opts.partitionUsable(entry.partition))
      return { ok: false, error: 'The identity it was downloaded with has been deleted. Download it again from the page.' };
    let ses: Session | null | undefined = rec.session;
    if (ses && entry.private && opts.sessionAlive && !opts.sessionAlive(ses)) return { ok: false, error: 'The private window it came from has closed.' };
    if (!ses && !entry.private) ses = opts.sessionFor?.(entry.partition) ?? null;
    if (!ses) return { ok: false, error: 'Download it again from the page.' };
    retries.push({ id: entry.id, url: entry.url, session: ses, at: now() });
    ses.downloadURL(entry.url);
    return { ok: true };
  }

  function action(rawId: unknown, act: unknown): { ok: boolean; error?: string } {
    const id = Number(rawId);
    const rec = recs.get(id);
    if (!rec) return { ok: false };
    const { entry, item } = rec;
    const isHeld = held.has(id);
    switch (act) {
      case 'open':
        if (isHeld || entry.state !== 'completed') return { ok: false }; // never open a file still awaiting a decision
        if (!checkFile(rec)) return { ok: false, error: 'deleted' };
        shell.openPath(entry.path);
        return { ok: true };
      case 'show':
        if (checkFile(rec) || (entry.state !== 'completed' && entry.path && exists(entry.path))) shell.showItemInFolder(entry.path);
        else shell.openPath(opts.downloadsDir());
        return { ok: true };
      case 'cancel':
        if (!item || rec.done || (entry.state !== 'progressing' && entry.state !== 'interrupted')) return { ok: false };
        item.cancel();
        return { ok: true };
      case 'pause':
        if (!item || rec.done || isHeld || entry.state !== 'progressing' || item.isPaused()) return { ok: false };
        item.pause();
        rec.meter.reset();
        report(rec, true);
        return { ok: true };
      case 'resume':
        if (!item || rec.done || isHeld) return { ok: false }; // only Keep resumes a held download
        if (entry.state === 'progressing' && item.isPaused()) {
          rec.meter.reset();
          item.resume();
          report(rec, true);
          return { ok: true };
        }
        return entry.state === 'interrupted' ? retry(rec) : { ok: false };
      case 'retry':
        if (isHeld) return { ok: false };
        return retry(rec);
      case 'copy':
        if (!entry.url || entry.url.startsWith('data:')) return { ok: false };
        clipboard.writeText(entry.url);
        return { ok: true };
      case 'remove':
        if (isHeld || entry.state === 'progressing' || (item && !rec.done)) return { ok: false };
        if (rec.timer) clearTimeout(rec.timer);
        recs.delete(id);
        persist();
        updateDock();
        return { ok: true };
      default:
        return { ok: false };
    }
  }

  /** Everything in the list, newest first; finished files that are gone are marked deleted. */
  function list(): DownloadUpdate[] {
    const all = [...recs.values()].sort((a, b) => b.entry.id - a.entry.id);
    for (const rec of all) {
      if (rec.entry.state === 'completed') {
        const there = !!rec.entry.path && exists(rec.entry.path);
        if (there) delete rec.entry.deleted;
        else rec.entry.deleted = true;
      }
    }
    return all.map(view);
  }

  /** "Clear list": forgets every download that isn't still going. Files stay on disk. */
  function clear(): DownloadUpdate[] {
    for (const rec of [...recs.values()]) {
      const going = rec.entry.state === 'progressing' || held.has(rec.entry.id) || (!!rec.item && !rec.done);
      if (!going) {
        if (rec.timer) clearTimeout(rec.timer);
        recs.delete(rec.entry.id);
      }
    }
    persist();
    updateDock();
    return list();
  }

  function openFolder(): void {
    shell.openPath(opts.downloadsDir());
  }

  async function icon(rawId: unknown): Promise<string | null> {
    const rec = recs.get(Number(rawId));
    if (!rec || rec.entry.state !== 'completed' || !checkFile(rec)) return null;
    const file = rec.entry.path;
    const cached = icons.get(file);
    if (cached) return cached;
    try {
      const img = await (opts.fileIcon ?? ((f: string) => app.getFileIcon(f, { size: 'normal' })))(file);
      if (img.isEmpty()) return null;
      const url = img.toDataURL();
      if (icons.size > 300) icons.clear();
      icons.set(file, url);
      return url;
    } catch {
      return null;
    }
  }

  /** Dragging a finished file out of the list (to Finder, Mail, another app). */
  async function drag(rawId: unknown): Promise<boolean> {
    const rec = recs.get(Number(rawId));
    const ui = opts.ui();
    if (!ui || !rec || held.has(rec.entry.id) || rec.entry.state !== 'completed' || !checkFile(rec)) return false;
    try {
      const img = await (opts.fileIcon ?? ((f: string) => app.getFileIcon(f, { size: 'normal' })))(rec.entry.path);
      if (img.isEmpty()) return false;
      ui.startDrag({ file: rec.entry.path, icon: img });
      return true;
    } catch {
      return false;
    }
  }

  const pending = (): DownloadWarningInfo[] => [...held.values()];

  const ipc = createUiIpc(opts.ui);
  ipc.handle('sec:downloadDecision', decide);
  ipc.handle('sec:pendingDownloads', pending);

  return { track, action, decide, pending, list, clear, openFolder, icon, drag };
}
