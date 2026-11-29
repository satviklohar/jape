// Screen sharing, the parts that don't need Electron: which capture sources a page may be offered,
// and the queue of picker requests waiting for the user (pushed to Jape's UI as media:pickRequest,
// answered with media:pick, refused on timeout or when the page goes away).
//
// Shared with the renderer (types only), so no Electron or Node imports here.

export type SourceKind = 'screen' | 'window';
export type ScreenAccess = 'granted' | 'denied' | 'not-determined' | 'restricted' | 'unknown';

/** One screen or window, as the picker shows it. */
export interface PickSource {
  id: string;
  name: string;
  kind: SourceKind;
  /** A JPEG data URL; null when the system gave no picture (e.g. a minimised window). */
  thumbnail: string | null;
  /** A PNG data URL of the owning app's icon (windows only). */
  appIcon?: string;
}

/** What Jape's UI receives as media:pickRequest. Sent again (same id) when the sources change. */
export interface PickRequestPayload {
  id: string;
  /** The page asking (top-level origin of the tab). */
  origin: string;
  /** Set when an embedded frame asked, not the page itself. */
  embeddedOrigin?: string;
  wcId: number;
  isPrivate: boolean;
  sources: PickSource[];
  /** True while sources are still being collected. */
  loading: boolean;
  error?: string;
  /** macOS Screen Recording permission for Jape. Anything but 'granted' means the picker explains how to turn it on. */
  screenAccess: ScreenAccess;
  /** Name System Settings lists the app under ("Electron" when running from source). */
  appName: string;
  platform: string;
  audioRequested: boolean;
  expiresAt: number;
}

export interface PickResolvedPayload {
  id: string;
  shared: boolean;
  end: PickEnd;
}

export type PickEnd = 'shared' | 'cancelled' | 'timeout' | 'gone' | 'no-ui' | 'overflow';

export const PICK_TIMEOUT_MS = 120_000;
const MAX_TOTAL = 6;
export const MAX_SOURCES = 60;
const MAX_NAME = 200;

/** An http(s) origin for a URL, or null. */
export function webOriginOf(url: unknown): string | null {
  if (typeof url !== 'string' || !url || url.length > 8192) return null;
  try {
    const u = new URL(url);
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || !u.hostname) return null;
    return u.origin;
  } catch {
    return null;
  }
}

/** Source ids look like "screen:69734272:0" or "window:1234:0"; the first two parts name the surface. */
export function sourceKey(id: string): string {
  return id.split(':').slice(0, 2).join(':');
}

export function sourceKind(id: unknown): SourceKind | null {
  if (typeof id !== 'string') return null;
  if (/^screen:[\w-]+:\d+$/.test(id)) return 'screen';
  if (/^window:[\w-]+:\d+$/.test(id)) return 'window';
  return null;
}

/** The minimal shape of desktopCapturer sources this needs (so tests don't need nativeImage). */
export interface RawSource {
  id: string;
  name: string;
  thumbnail: string | null;
  appIcon?: string | null;
}

/**
 * Turns what desktopCapturer found into what the picker may show: only screens and windows with a
 * recognisable id, never Jape's own windows (their media source ids are in `ownIds`), no
 * duplicates, screens first, names trimmed. At most MAX_SOURCES.
 */
export function filterSources(raw: readonly RawSource[], ownIds: readonly string[]): PickSource[] {
  const own = new Set(ownIds.filter((x) => typeof x === 'string' && x).map(sourceKey));
  const seen = new Set<string>();
  const out: PickSource[] = [];
  for (const s of raw) {
    const kind = sourceKind(s?.id);
    if (!kind) continue;
    const key = sourceKey(s.id);
    if (own.has(key) || seen.has(key)) continue;
    seen.add(key);
    const name = typeof s.name === 'string' ? s.name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME) : '';
    // Windows without a title are usually invisible helper windows.
    if (kind === 'window' && !name) continue;
    out.push({
      id: s.id,
      name: name || 'Screen',
      kind,
      thumbnail: typeof s.thumbnail === 'string' && s.thumbnail.startsWith('data:image/') ? s.thumbnail : null,
      ...(kind === 'window' && typeof s.appIcon === 'string' && s.appIcon.startsWith('data:image/') ? { appIcon: s.appIcon } : {}),
    });
  }
  out.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'screen' ? -1 : 1));
  // Screens get numbered names when the system calls them all "Entire Screen".
  const screens = out.filter((s) => s.kind === 'screen');
  if (screens.length > 1 && new Set(screens.map((s) => s.name)).size < screens.length) screens.forEach((s, i) => (s.name = `Screen ${i + 1}`));
  return out.slice(0, MAX_SOURCES);
}

export interface PickResult {
  /** The chosen source, or null when the user cancelled (or the request ended otherwise). */
  source: PickSource | null;
  end: PickEnd;
}

export type PickRequestInput = Omit<PickRequestPayload, 'id' | 'expiresAt' | 'sources' | 'loading'>;

interface Pending {
  payload: PickRequestPayload;
  resolve: (r: PickResult) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface PickQueue {
  /** Shows the picker (loading); resolves when the user answers or the request ends. */
  request(input: PickRequestInput): { id: string; result: Promise<PickResult> };
  /** New sources (or an error / changed permission) for a request still waiting. */
  update(id: string, patch: Partial<Pick<PickRequestPayload, 'sources' | 'loading' | 'error' | 'screenAccess'>>): boolean;
  /** The user's choice: a source id from the ones offered, or null to cancel. False if there is no such request or source. */
  answer(id: unknown, sourceId: unknown): boolean;
  /** Ends every request from one page (it navigated away or closed). */
  cancelFor(wcId: number): void;
  get(id: unknown): PickRequestPayload | undefined;
  pending(): PickRequestPayload[];
}

export function createPickQueue(opts: {
  /** Sends to Jape's UI; returns false if the UI isn't there. */
  send: (channel: string, payload: unknown) => boolean;
  newId: () => string;
  timeoutMs?: number;
  now?: () => number;
}): PickQueue {
  const timeoutMs = opts.timeoutMs ?? PICK_TIMEOUT_MS;
  const now = opts.now ?? Date.now;
  const byId = new Map<string, Pending>();

  function finish(p: Pending, source: PickSource | null, end: PickEnd) {
    if (!byId.delete(p.payload.id)) return;
    clearTimeout(p.timer);
    p.resolve({ source, end });
    opts.send('media:pickResolved', { id: p.payload.id, shared: !!source, end } satisfies PickResolvedPayload);
  }
  const copy = (p: PickRequestPayload): PickRequestPayload => ({ ...p, sources: p.sources.map((s) => ({ ...s })) });

  return {
    request(input) {
      const id = opts.newId();
      const payload: PickRequestPayload = { ...input, id, sources: [], loading: true, expiresAt: now() + timeoutMs };
      let resolve!: (r: PickResult) => void;
      const result = new Promise<PickResult>((r) => (resolve = r));
      // One picker per page: a page asking again while its picker is open is refused (as Chrome does).
      const busyPage = [...byId.values()].some((p) => p.payload.wcId === input.wcId);
      if (busyPage || byId.size >= MAX_TOTAL) {
        resolve({ source: null, end: 'overflow' });
        return { id, result };
      }
      const p: Pending = { payload, resolve, timer: setTimeout(() => finish(p, null, 'timeout'), timeoutMs) };
      byId.set(id, p);
      if (!opts.send('media:pickRequest', copy(payload))) finish(p, null, 'no-ui');
      return { id, result };
    },
    update(id, patch) {
      const p = byId.get(id);
      if (!p) return false;
      Object.assign(p.payload, patch);
      if (!opts.send('media:pickRequest', copy(p.payload))) finish(p, null, 'no-ui');
      return true;
    },
    answer(id, sourceId) {
      if (typeof id !== 'string') return false;
      const p = byId.get(id);
      if (!p) return false;
      if (sourceId === null) {
        finish(p, null, 'cancelled');
        return true;
      }
      if (typeof sourceId !== 'string') return false;
      // Only a source this picker actually offered (and not while it is still loading, or blocked by macOS).
      const source = p.payload.sources.find((s) => s.id === sourceId);
      if (!source || p.payload.loading || p.payload.screenAccess !== 'granted') return false;
      finish(p, { ...source }, 'shared');
      return true;
    },
    cancelFor(wcId) {
      for (const p of [...byId.values()]) if (p.payload.wcId === wcId) finish(p, null, 'gone');
    },
    get: (id) => (typeof id === 'string' && byId.has(id) ? copy(byId.get(id)!.payload) : undefined),
    pending: () => [...byId.values()].map((p) => copy(p.payload)),
  };
}

/** "meet.jit.si" from "https://meet.jit.si". */
export function hostOfOrigin(origin: string): string {
  try {
    return new URL(origin).host || origin;
  } catch {
    return origin;
  }
}
