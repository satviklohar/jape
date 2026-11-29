import { app, session, type Session } from 'electron';
import type { UiIpc } from '../core/ui-ipc';
import type { KeyValueStore } from '../database/kv';
import type { WebSessions } from '../browser/web-sessions';
import type { SettingsStore } from '../settings/settings';
import type { RequestHeaders } from './request-headers';
import type { HistoryStore } from '../history/history-store';
import type { SiteTimeStore } from '../history/site-time-store';
import { createIdentitiesStore } from '../browser/identities';
import { DEFAULT_PARTITION, identityPartition } from '../browser/partitions';
import { createPrivacyHeaders, createPrivacyStats } from './privacy-headers';
import { clearBrowsingData, installClearOnExit } from './privacy-exit';

/**
 * Third-party cookie blocking, Global Privacy Control, clear-on-exit (channels sec:*).
 * Settings are read live on every request, so toggling them applies immediately.
 */
export function registerPrivacy(
  ipc: UiIpc,
  deps: { kv: KeyValueStore; sessions: WebSessions; settings: SettingsStore; requestHeaders: RequestHeaders; history: HistoryStore; siteTime: SiteTimeStore },
): void {
  const stats = createPrivacyStats(deps.kv);
  deps.requestHeaders.add(createPrivacyHeaders({ settings: () => deps.settings.get(), onCookiesBlocked: () => stats.cookieBlocked() }));

  ipc.handle('sec:privacyStats', () => stats.today());

  // Every saved (on-disk) web session: the ones opened this run, plus every identity's partition,
  // even if it wasn't used this time (its data from earlier runs is still on disk).
  const savedSessions = (): Session[] => {
    const partitions = new Set([DEFAULT_PARTITION, ...createIdentitiesStore(deps.kv).list().filter((i) => i.id !== 'default').map((i) => identityPartition(i.id))]);
    const opened = deps.sessions.all().filter((s) => s.isPersistent());
    return [...new Set([...opened, ...[...partitions].map((p) => session.fromPartition(p))])];
  };

  installClearOnExit({
    app: {
      on: (event, listener) =>
        app.on(event, (e) => {
          stats.flush(); // before the database closes on will-quit
          listener(e);
        }),
      quit: () => app.quit(),
    },
    enabled: () => deps.settings.get().clearOnExit,
    clear: () => clearBrowsingData({ history: deps.history, siteTime: deps.siteTime, sessions: savedSessions }),
  });
}
