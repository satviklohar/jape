// "Clear browsing data when Jape quits".
//
// Clears: history, Site Time, and for every saved web session (the default identity and every
// other identity) cookies, site storage (localStorage, IndexedDB, service workers, cache storage…),
// the HTTP cache and HTTP auth logins. Keeps: saved passwords, bookmarks, notes, settings and
// identities themselves. Private windows keep nothing on disk anyway.
//
// Clearing is asynchronous, so the first quit is held back, the data is cleared, and then Jape quits
// for real (with a time limit so a stuck clear can never stop Jape from quitting).

export interface ClearableSession {
  clearStorageData(): Promise<void>;
  clearCache(): Promise<void>;
  clearAuthCache?(): Promise<void>;
}

export interface QuitApp {
  on(event: 'before-quit', listener: (e: { preventDefault(): void }) => void): unknown;
  quit(): void;
}

export const CLEAR_TIMEOUT_MS = 10_000;

export async function clearBrowsingData(deps: {
  history: { clear(): void };
  siteTime: { clear(): void };
  sessions: () => ClearableSession[];
}): Promise<{ failed: number }> {
  let failed = 0;
  const attempt = (fn: () => void) => {
    try {
      fn();
    } catch (err) {
      failed++;
      console.error('Clear on exit:', (err as Error).message);
    }
  };
  attempt(() => deps.history.clear());
  attempt(() => deps.siteTime.clear());
  const unique = [...new Set(deps.sessions())];
  const results = await Promise.allSettled(
    unique.flatMap((ses) => [ses.clearStorageData(), ses.clearCache(), ...(ses.clearAuthCache ? [ses.clearAuthCache()] : [])]),
  );
  for (const r of results) {
    if (r.status === 'rejected') {
      failed++;
      console.error('Clear on exit:', (r.reason as Error)?.message ?? r.reason);
    }
  }
  return { failed };
}

/**
 * Holds the first quit while browsing data is cleared, then quits again. `beforeClear` runs first
 * whether or not clearing is on (e.g. to save pending statistics).
 */
export function installClearOnExit(deps: {
  app: QuitApp;
  enabled: () => boolean;
  clear: () => Promise<unknown>;
  timeoutMs?: number;
}): void {
  let phase: 'idle' | 'clearing' | 'done' = 'idle';
  deps.app.on('before-quit', (e) => {
    if (phase === 'done') return;
    if (phase === 'clearing') {
      e.preventDefault(); // a second Cmd+Q while clearing: keep waiting
      return;
    }
    if (!deps.enabled()) return;
    e.preventDefault();
    phase = 'clearing';
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, deps.timeoutMs ?? CLEAR_TIMEOUT_MS);
    });
    Promise.race([deps.clear().catch((err) => console.error('Clear on exit failed:', err)), limit]).finally(() => {
      clearTimeout(timer);
      phase = 'done';
      deps.app.quit();
    });
  });
}
