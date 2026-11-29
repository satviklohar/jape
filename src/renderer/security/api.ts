import { invoke } from '../bridge';
import type { Decision, PermissionRequestPayload, PermissionState, PermissionsSummary, SiteCertificate, SitePermissionsView, StoredSite } from '../../security/permissions-kinds';

// Calls to the main process for site permissions, Site information and the Security Center.
// Channels marked "others" belong to the navigation guard / privacy / passwords modules and may not
// be there yet: callers show a calm "not available" state when they fail.

export interface SbStatus {
  enabled: boolean;
  configured: boolean;
  source: 'env' | 'saved' | null;
  error?: string;
}
export interface SecStats {
  httpsUpgrades: number;
  unsafeBlocked: number;
  downloadsWarned: number;
}
export interface Checkup {
  total: number;
  weak: number;
  reused: number;
  breached: number | null;
  checkedAt: number | null;
  unchecked?: number;
}

export const sec = {
  answer: (id: string, decision: Decision, remember: boolean) => invoke<boolean>('sec:permissionAnswer', id, decision, remember),
  pending: () => invoke<PermissionRequestPayload[]>('sec:pendingPermissions'),
  sitePermissions: (partition: string, origin: string) => invoke<SitePermissionsView>('sec:sitePermissions', partition, origin),
  setSitePermission: (partition: string, origin: string, kind: string, state: PermissionState) => invoke<SitePermissionsView>('sec:setSitePermission', partition, origin, kind, state),
  resetSite: (partition: string, origin: string) => invoke<SitePermissionsView>('sec:resetSitePermissions', partition, origin),
  certificate: (host: string, partition: string) => invoke<SiteCertificate | null>('sec:siteCertificate', host, partition),
  siteData: (partition: string, origin: string) => invoke<{ site: string; cookies: number; available: boolean }>('sec:siteData', partition, origin),
  clearSiteData: (partition: string, origin: string) => invoke<{ site: string; removed: number }>('sec:clearSiteData', partition, origin),
  allSites: () => invoke<StoredSite[]>('sec:allSitePermissions'),
  resetAll: () => invoke<StoredSite[]>('sec:resetAllPermissions'),
  summary: () => invoke<PermissionsSummary>('sec:permissionsSummary'),
  // others
  sbStatus: () => invoke<SbStatus>('sec:sbStatus'),
  sbSaveKey: (key: string) => invoke<{ ok: true } | { error: string }>('sec:sbSaveKey', key),
  sbClearKey: () => invoke<unknown>('sec:sbClearKey'),
  httpsExceptions: () => invoke<string[]>('sec:httpsExceptions'),
  removeHttpsException: (host: string) => invoke<string[]>('sec:removeHttpsException', host),
  stats: () => invoke<SecStats>('sec:stats'),
  privacyStats: () => invoke<{ thirdPartyCookiesBlocked: number }>('sec:privacyStats'),
  checkup: () => invoke<Checkup>('pw:checkup'),
};

/** A readable message from an IPC failure (strips Electron's "Error invoking remote method…" prefix). */
export function errorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? 'Something went wrong');
  return raw.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') || 'Something went wrong';
}

/** "https://www.example.com" → "www.example.com" (keeps a port). */
export function hostOf(origin: string): string {
  try {
    return new URL(origin).host;
  } catch {
    return origin;
  }
}

export function originOfUrl(url: string | undefined | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.origin : null;
  } catch {
    return null;
  }
}

export const isLocalHost = (hostname: string) => {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h.endsWith('.localhost') || h === '::1' || /^127(\.\d{1,3}){3}$/.test(h);
};

/**
 * Opens another workspace (e.g. Passwords → Checkup). The browser UI owns workspace switching, so
 * this goes through its own sidebar button, then asks for the section.
 */
export function openWorkspace(name: string, section: string | null = null): boolean {
  const button = document.querySelector<HTMLElement>(`.nav-chip[data-workspace="${name}"], .nav-item[data-workspace="${name}"]:not([data-section])`);
  if (!button) return false;
  button.click();
  if (section) window.japeWorkspaces?.show(name, section);
  return true;
}
