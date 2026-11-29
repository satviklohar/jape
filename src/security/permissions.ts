import type { Cookie, Session, WebContents } from 'electron';
import type { UiIpc } from '../core/ui-ipc';
import type { KeyValueStore } from '../database/kv';
import type { WebSessions } from '../browser/web-sessions';
import { DEFAULT_PARTITION, isAllowedPartition, isPrivatePartition } from '../browser/partitions';
import {
  SENSITIVE_KINDS,
  SETTABLE_KINDS,
  baseOf,
  isOneShot,
  isPermissionState,
  parseKind,
  type Decision,
  type PermissionsSummary,
  type SitePermissionsView,
} from './permissions-kinds';
import { cleanOrigin, evaluateCheck, evaluateRequest, isSecureOrigin, originOf, registrableDomain, type RequestDetails } from './permissions-policy';
import { createPermissionStore, type PermissionStore } from './permissions-store';
import { createPromptQueue, type PromptQueue } from './permissions-prompts';
import { createCertCache, type CertCache } from './site-certs';

/**
 * Site permissions (camera, microphone, location, notifications…) and Site information
 * (channels sec:*), for every web session: the default identity, other identities and private windows.
 *
 * Electron grants web pages everything unless told otherwise; this replaces that with
 * permissions-policy.ts: harmless things allowed, powerful ones asked about per site, the rest
 * refused. USB, serial and HID device access is always refused.
 */
export function registerSitePermissions(ipc: UiIpc, deps: { kv: KeyValueStore; sessions: WebSessions; ui: () => WebContents | null }) {
  const sitePermissions = createSitePermissions(deps);
  sitePermissions.registerIpc(ipc);
  deps.sessions.onSession((ses, info) => sitePermissions.installOnSession(ses, info));
  return sitePermissions;
}

interface TempGrant {
  partition: string;
  origin: string;
  d: Map<string, Decision>;
}

const STORAGE_TYPES = ['cookies', 'filesystem', 'indexdb', 'localstorage', 'shadercache', 'serviceworkers', 'cachestorage'] as const;

function safeUrl(wc: WebContents | null | undefined): string {
  try {
    return wc && !wc.isDestroyed() ? wc.getURL() : '';
  } catch {
    return '';
  }
}

const cookieUrl = (c: Cookie) => `${c.secure ? 'https' : 'http'}://${(c.domain ?? '').replace(/^\./, '')}${c.path || '/'}`;

/** The pieces, separately reachable so they can be tested without Electron windows. */
export function createSitePermissions(deps: { kv: KeyValueStore; sessions: WebSessions; ui: () => WebContents | null }) {
  const store: PermissionStore = createPermissionStore(deps.kv);
  const certs: CertCache = createCertCache();
  const send = (channel: string, payload: unknown): boolean => {
    const ui = deps.ui();
    if (!ui || ui.isDestroyed()) return false;
    ui.send(channel, payload);
    return true;
  };
  const prompts: PromptQueue = createPromptQueue({ send });
  /** Answers given without "Remember", for one page (webContents id) while it stays on that site. */
  const temp = new Map<number, TempGrant>();
  const known = new Map<string, Session>();
  const watched = new WeakSet<WebContents>();
  const changed = () => send('sec:permissionsChanged', {});

  const lookupFor = (partition: string, wcId: number | null, origin: string | null) => (kind: string) => {
    if (!origin) return undefined;
    const t = wcId === null ? undefined : temp.get(wcId);
    return (t && t.origin === origin && t.partition === partition ? t.d.get(kind) : undefined) ?? store.get(partition, origin, kind);
  };

  function watch(wc: WebContents) {
    if (watched.has(wc)) return;
    watched.add(wc);
    const id = wc.id;
    // A prompt belongs to the page that asked: it goes away when the tab navigates or closes.
    wc.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) prompts.cancelFor(id);
    });
    wc.on('did-navigate', (_e, url) => {
      const t = temp.get(id);
      if (t && originOf(url) !== t.origin) temp.delete(id);
    });
    wc.once('destroyed', () => {
      prompts.cancelFor(id);
      temp.delete(id);
    });
  }

  function applyAnswer(wc: WebContents, partition: string, origin: string, kinds: string[], decision: Decision, remember: boolean) {
    for (const kind of kinds) {
      // In a private window "remember" means "for this private session" — the store keeps it in memory.
      if (remember && store.set(partition, origin, kind, decision)) continue;
      if (decision === 'allow' && isOneShot(kind)) continue; // screen sharing / file editing: this request only
      if (wc.isDestroyed()) continue;
      let t = temp.get(wc.id);
      if (!t || t.origin !== origin || t.partition !== partition) temp.set(wc.id, (t = { partition, origin, d: new Map() }));
      t.d.set(kind, decision);
    }
    changed();
  }

  function forgetTemp(partition: string, origin: string, kind?: string) {
    for (const [id, t] of temp) {
      if (t.partition !== partition || t.origin !== origin) continue;
      if (kind) t.d.delete(kind);
      else temp.delete(id);
    }
  }

  function installOnSession(ses: Session, { partition, isPrivate }: { partition: string; isPrivate: boolean }) {
    known.set(partition, ses);

    ses.setPermissionRequestHandler((wc, permission, callback, details) => {
      let replied = false;
      const reply = (granted: boolean) => {
        if (replied) return;
        replied = true;
        try {
          callback(granted);
        } catch {
          // the page is gone
        }
      };
      try {
        const topUrl = safeUrl(wc);
        const topOrigin = originOf(topUrl);
        const verdict = evaluateRequest({
          permission,
          details: details as RequestDetails,
          topUrl,
          // Only tabs can show a prompt (not e.g. the Google sign-in window), and only while Jape's UI is up.
          canPrompt: wc.getType() === 'webview' && !!deps.ui(),
          lookup: lookupFor(partition, wc.id, topOrigin),
        });
        if (verdict.action !== 'ask') return reply(verdict.action === 'allow');
        watch(wc);
        prompts
          .request({ origin: verdict.origin, kinds: verdict.kinds, partition, isPrivate, wcId: wc.id, ...(verdict.embeddedOrigin ? { embeddedOrigin: verdict.embeddedOrigin } : {}) })
          .then((result) => {
            if (result.end === 'answered') applyAnswer(wc, partition, verdict.origin, verdict.kinds, result.decision, result.remember);
            // Grant only to the same page, still on the same site.
            reply(result.decision === 'allow' && !wc.isDestroyed() && originOf(safeUrl(wc)) === verdict.origin);
          })
          .catch(() => reply(false));
      } catch {
        reply(false);
      }
    });

    ses.setPermissionCheckHandler((wc, permission, requestingOrigin, details) => {
      try {
        // Service workers check without a page (wc is null): their own origin is the site.
        const topUrl = (wc ? safeUrl(wc) : '') || details.embeddingOrigin || requestingOrigin;
        return evaluateCheck({
          permission,
          mediaType: details.mediaType,
          topUrl,
          requestingOrigin,
          lookup: lookupFor(partition, wc && !wc.isDestroyed() ? wc.id : null, originOf(topUrl)),
        });
      } catch {
        return false;
      }
    });

    // USB, serial and HID devices: never, for any page.
    ses.setDevicePermissionHandler(() => false);
    ses.on('select-hid-device', (event, _details, callback) => {
      event.preventDefault();
      callback();
    });
    ses.on('select-serial-port', (event, _ports, _wc, callback) => {
      event.preventDefault();
      callback('');
    });
    ses.on('select-usb-device', (event, _details, callback) => {
      event.preventDefault();
      callback();
    });

    // Certificate details for Site information; Chromium's verdict is always kept.
    ses.setCertificateVerifyProc(certs.verifier(partition));
  }

  // ---------- helpers for the UI channels ----------

  const isLive = (partition: string) => {
    const ses = known.get(partition);
    return !!ses && deps.sessions.all().includes(ses);
  };
  /** Private windows that ended: forget their answers and certificates. */
  function pruneEnded() {
    for (const site of store.list())
      if (site.isPrivate && !isLive(site.partition)) {
        store.dropPartition(site.partition);
        certs.dropPartition(site.partition);
      }
  }
  function sessionFor(partition: string): Session | null {
    if (isPrivatePartition(partition)) return isLive(partition) ? known.get(partition)! : null;
    return deps.sessions.get(partition);
  }

  function checkSite(partition: unknown, origin: unknown): { partition: string; origin: string } {
    if (!isAllowedPartition(partition)) throw new Error('Unknown identity.');
    const clean = cleanOrigin(origin);
    if (!clean) throw new Error('Only http and https sites have permissions.');
    return { partition, origin: clean };
  }

  function view(partition: string, origin: string): SitePermissionsView {
    const saved = store.site(partition, origin);
    const secure = isSecureOrigin(origin);
    const kinds = [...SETTABLE_KINDS, ...Object.keys(saved).filter((k) => !(SETTABLE_KINDS as readonly string[]).includes(k)).sort()];
    return {
      partition,
      origin,
      isPrivate: isPrivatePartition(partition),
      secure,
      rows: kinds.map((kind) => ({ kind, state: saved[kind] ?? 'ask', available: secure || baseOf(kind) === 'openExternal' })),
    };
  }

  function summary(): PermissionsSummary {
    pruneEnded();
    const sites = store.list();
    const allowed: Record<string, number> = {};
    let blocked = 0;
    let sensitive = 0;
    for (const site of sites) {
      let hasSensitive = false;
      for (const [kind, decision] of Object.entries(site.decisions)) {
        const base = baseOf(kind);
        if (!base) continue;
        if (decision === 'block') {
          blocked++;
          continue;
        }
        allowed[base] = (allowed[base] ?? 0) + 1;
        if (SENSITIVE_KINDS.has(base)) hasSensitive = true;
      }
      if (hasSensitive) sensitive++;
    }
    return { sites: sites.length, sitesWithSensitiveAccess: sensitive, allowed, blocked, pending: prompts.pending().length };
  }

  async function siteData(partition: string, origin: string) {
    const host = new URL(origin).hostname;
    const site = registrableDomain(host) ?? host;
    const ses = sessionFor(partition);
    if (!ses) return { site, cookies: 0, available: false };
    const cookies = await ses.cookies.get({ domain: site });
    return { site, cookies: cookies.length, available: true };
  }

  async function clearSiteData(partition: string, origin: string) {
    const host = new URL(origin).hostname;
    const site = registrableDomain(host) ?? host;
    const ses = sessionFor(partition);
    if (!ses) throw new Error('This private window has ended; its data is already gone.');
    const cookies = await ses.cookies.get({ domain: site });
    const results = await Promise.allSettled(cookies.map((c) => ses.cookies.remove(cookieUrl(c), c.name)));
    const origins = new Set([origin]);
    const isDomainName = site.includes('.') && !/^[\d.]+$/.test(site) && !site.includes(':');
    if (isDomainName) {
      origins.add(`https://${site}`);
      origins.add(`https://www.${site}`);
    }
    for (const o of origins) if (cleanOrigin(o)) await ses.clearStorageData({ origin: o, storages: [...STORAGE_TYPES] });
    await ses.cookies.flushStore().catch(() => {});
    return { site, removed: results.filter((r) => r.status === 'fulfilled').length };
  }

  function registerIpc(ipc: UiIpc) {
    const { handle } = ipc;

    // ----- prompts -----
    handle('sec:permissionAnswer', (id: unknown, decision: unknown, remember: unknown) => prompts.answer(id, decision, remember));
    handle('sec:pendingPermissions', () => prompts.pending());

    // ----- one site (Site information) -----
    handle('sec:sitePermissions', (partition: unknown, origin: unknown) => {
      const s = checkSite(partition, origin);
      return view(s.partition, s.origin);
    });
    handle('sec:setSitePermission', (partition: unknown, origin: unknown, kind: unknown, state: unknown) => {
      const s = checkSite(partition, origin);
      if (!parseKind(kind)) throw new Error('Unknown permission.');
      if (!isPermissionState(state)) throw new Error('Choose Ask, Allow or Block.');
      if (state === 'allow' && isOneShot(kind as string)) throw new Error('Jape asks every time for this one.');
      if (state === 'allow' && !isSecureOrigin(s.origin) && baseOf(kind as string) !== 'openExternal')
        throw new Error('Sites without a secure connection can\'t be given this.');
      store.set(s.partition, s.origin, kind as string, state);
      forgetTemp(s.partition, s.origin, kind as string);
      changed();
      return view(s.partition, s.origin);
    });
    handle('sec:resetSitePermissions', (partition: unknown, origin: unknown) => {
      const s = checkSite(partition, origin);
      store.resetSite(s.partition, s.origin);
      forgetTemp(s.partition, s.origin);
      changed();
      return view(s.partition, s.origin);
    });
    handle('sec:siteCertificate', (host: unknown, partition: unknown) => {
      if (partition !== undefined && partition !== null && !isAllowedPartition(partition)) throw new Error('Unknown identity.');
      return certs.get(typeof partition === 'string' ? partition : DEFAULT_PARTITION, host);
    });
    handle('sec:siteData', (partition: unknown, origin: unknown) => {
      const s = checkSite(partition, origin);
      return siteData(s.partition, s.origin);
    });
    handle('sec:clearSiteData', (partition: unknown, origin: unknown) => {
      const s = checkSite(partition, origin);
      return clearSiteData(s.partition, s.origin);
    });

    // ----- every site (Security Center) -----
    handle('sec:allSitePermissions', () => {
      pruneEnded();
      return store.list();
    });
    handle('sec:resetAllPermissions', () => {
      store.resetAll();
      temp.clear();
      changed();
      return [];
    });
    handle('sec:permissionsSummary', () => summary());
  }

  return { installOnSession, registerIpc, store, certs, prompts, summary, dropPartition: (p: string) => (store.dropPartition(p), certs.dropPartition(p)) };
}
