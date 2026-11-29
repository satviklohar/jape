import os from 'node:os';
import { app, webContents as allWebContents, type WebContents } from 'electron';
import type { UiIpc } from '../core/ui-ipc';
import type { WebSessions } from '../browser/web-sessions';
import { buildSnapshot, cleanWcIds, type MetricInput, type PerfSnapshot, type TabProcesses } from './perf-logic';

/**
 * Main-process side of the Performance panel: memory and CPU per tab (channels perf:*).
 *
 * perf:snapshot(wcIds) reads app.getAppMetrics() and maps each awake tab (by the webContents id
 * the UI knows it by) to the processes it runs in. Only tabs are looked at: webview webContents in
 * one of Jape's web sessions. Everything else counts towards "Jape itself".
 */
export function registerPerformance(ipc: UiIpc, deps: { sessions: WebSessions; ui: () => WebContents | null }): void {
  const perf = createPerformance({
    metrics: () => app.getAppMetrics(),
    fromId: (id) => allWebContents.fromId(id) ?? null,
    isWebSession: (wc) => deps.sessions.isWebSession(wc.session),
    ui: deps.ui,
    systemKB: () => os.totalmem() / 1024,
  });
  ipc.handle('perf:snapshot', (wcIds: unknown) => perf.snapshot(wcIds));
}

/** The pieces, testable without Electron. */
export function createPerformance(deps: {
  metrics: () => readonly MetricInput[];
  fromId: (id: number) => WebContents | null;
  isWebSession: (wc: WebContents) => boolean;
  ui: () => WebContents | null;
  systemKB: () => number;
  now?: () => number;
}) {
  /** The processes of one tab, or null if wcId isn't a live tab. */
  function tabProcesses(wcId: number): TabProcesses | null {
    try {
      const wc = deps.fromId(wcId);
      if (!wc || wc.isDestroyed() || wc.getType() !== 'webview' || !deps.isWebSession(wc)) return null;
      const mainPid = wc.getOSProcessId();
      if (!Number.isSafeInteger(mainPid) || mainPid <= 0) return null;
      const pids = new Set<number>([mainPid]);
      // Out-of-process iframes (site isolation) run in processes of their own.
      try {
        for (const f of wc.mainFrame?.framesInSubtree ?? []) if (Number.isSafeInteger(f.osProcessId) && f.osProcessId > 0) pids.add(f.osProcessId);
      } catch {
        // frames went away mid-read: the page's own process is enough
      }
      return { wcId, mainPid, pids: [...pids] };
    } catch {
      return null;
    }
  }

  function snapshot(wcIds: unknown): PerfSnapshot {
    const ids = cleanWcIds(wcIds);
    const tabs: TabProcesses[] = [];
    const missing: number[] = [];
    for (const id of ids) {
      const t = tabProcesses(id);
      if (t) tabs.push(t);
      else missing.push(id);
    }
    let uiPid: number | null = null;
    try {
      const ui = deps.ui();
      uiPid = ui && !ui.isDestroyed() ? ui.getOSProcessId() : null;
    } catch {
      uiPid = null;
    }
    return buildSnapshot({ metrics: deps.metrics(), tabs, missing, uiPid, systemKB: deps.systemKB(), at: (deps.now ?? Date.now)() });
  }

  return { snapshot, tabProcesses };
}
