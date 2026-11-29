import type { KeyValueStore } from '../database/kv';
import { isPlainObject } from '../core/url';

export const ACCENTS = ['sunset', 'ocean', 'forest', 'grape', 'mono'] as const;
export const SEARCH_ENGINES = ['google', 'duckduckgo', 'bing', 'brave', 'ecosia', 'startpage', 'yahoo', 'qwant', 'mojeek'] as const;
const FLAGS = ['adblock', 'autoSleep', 'restoreTabs', 'sidebarCollapsed', 'httpsOnly', 'blockThirdPartyCookies', 'globalPrivacyControl', 'safeBrowsing', 'downloadWarnings', 'clearOnExit'] as const;

export interface Settings {
  theme: 'light' | 'dark' | null; // null = follow the system
  accent: (typeof ACCENTS)[number];
  searchEngine: (typeof SEARCH_ENGINES)[number];
  adblock: boolean;
  /** Upgrade http:// to https://, and warn before loading a page that only works without it. */
  httpsOnly: boolean;
  /** Don't send cookies to third-party sites embedded in a page (stops cross-site tracking). */
  blockThirdPartyCookies: boolean;
  /** Send the Global Privacy Control signal (Sec-GPC: 1) asking sites not to sell or share data. */
  globalPrivacyControl: boolean;
  /** Check pages against Google Safe Browsing (needs an API key; off until set up). */
  safeBrowsing: boolean;
  /** Ask before keeping apps, installers and scripts you download. */
  downloadWarnings: boolean;
  /**
   * Clear history, Site Time, cookies, site data and cache for all identities when Jape quits, and
   * don't reopen the last tabs. Saved passwords and bookmarks are kept.
   */
  clearOnExit: boolean;
  /** Minutes before an unused tab goes to sleep (when autoSleep is on). */
  sleepAfterMinutes: 5 | 10 | 30 | 60;
  autoSleep: boolean;
  restoreTabs: boolean;
  sidebarCollapsed: boolean;
}

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  theme: null,
  accent: 'ocean',
  searchEngine: 'google',
  adblock: true,
  httpsOnly: true,
  blockThirdPartyCookies: true,
  globalPrivacyControl: true,
  safeBrowsing: false,
  downloadWarnings: true,
  clearOnExit: false,
  sleepAfterMinutes: 10,
  autoSleep: true,
  restoreTabs: true,
  sidebarCollapsed: false,
});

const includes = <T extends string>(list: readonly T[], value: unknown): value is T => list.includes(value as T);

/**
 * Returns `current` with the valid parts of `patch` applied. Unknown keys and invalid values are
 * ignored, so the UI (or anything pretending to be it) can't store junk.
 */
export function applySettingsPatch(current: Settings, patch: unknown): Settings {
  const next = { ...current };
  if (!isPlainObject(patch)) return next;
  if ('theme' in patch && (patch.theme === 'light' || patch.theme === 'dark' || patch.theme === null)) next.theme = patch.theme;
  if (includes(ACCENTS, patch.accent)) next.accent = patch.accent;
  if (includes(SEARCH_ENGINES, patch.searchEngine)) next.searchEngine = patch.searchEngine;
  for (const key of FLAGS) if (typeof patch[key] === 'boolean') next[key] = patch[key];
  if ([5, 10, 30, 60].includes(patch.sleepAfterMinutes as number)) next.sleepAfterMinutes = patch.sleepAfterMinutes as Settings['sleepAfterMinutes'];
  return next;
}

export interface SettingsStore {
  get(): Settings;
  /** Applies a patch and returns the new settings plus which keys actually changed. */
  update(patch: unknown): { settings: Settings; changed: (keyof Settings)[] };
  /** Called after any change, with the new settings and the keys that changed. */
  onChange(listener: (settings: Settings, changed: (keyof Settings)[]) => void): void;
}

export function createSettingsStore(kv: KeyValueStore): SettingsStore {
  // Stored settings pass through the same validation, so a hand-edited database can't break Jape.
  let settings = applySettingsPatch({ ...DEFAULT_SETTINGS }, kv.get('settings', {}));
  const listeners: ((s: Settings, changed: (keyof Settings)[]) => void)[] = [];
  return {
    get: () => settings,
    update(patch) {
      const next = applySettingsPatch(settings, patch);
      const changed = (Object.keys(next) as (keyof Settings)[]).filter((k) => next[k] !== settings[k]);
      settings = next;
      if (changed.length) {
        kv.set('settings', settings);
        for (const l of listeners) l(settings, changed);
      }
      return { settings, changed };
    },
    onChange: (listener) => void listeners.push(listener),
  };
}
