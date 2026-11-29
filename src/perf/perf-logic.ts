// Performance panel, the parts that don't need Electron: turning app.getAppMetrics() into memory
// and CPU per tab and for "Jape itself", estimating what sleeping tabs would free, and formatting.
// Used by the main process (perf-ipc.ts) and by the panel (renderer), so no Electron/Node imports.

/** The fields of Electron's ProcessMetric this uses. Memory is in kilobytes. */
export interface MetricInput {
  pid: number;
  type: string;
  memory: { workingSetSize: number };
  cpu: { percentCPUUsage: number };
  name?: string;
  serviceName?: string;
}

/** Which processes one awake tab runs in: its own page, plus out-of-process iframes (site isolation). */
export interface TabProcesses {
  wcId: number;
  mainPid: number;
  pids: number[];
}

export interface TabUsage {
  wcId: number;
  /** Memory of every process the tab uses (shared ones counted in full). */
  memoryKB: number;
  /** Memory only this tab uses: about what putting it to sleep frees. */
  exclusiveKB: number;
  cpu: number;
  pids: number[];
  /** How many other tabs run in the same page process. */
  sharedWith: number;
}

export type JapeGroupId = 'browser' | 'gpu' | 'utility' | 'interface' | 'other';
export interface JapeGroup {
  id: JapeGroupId;
  label: string;
  memoryKB: number;
  cpu: number;
  processes: number;
}

export interface TabProcess {
  pid: number;
  memoryKB: number;
  cpu: number;
  wcIds: number[];
}

export interface PerfSnapshot {
  at: number;
  /** Everything Jape uses: every process, tabs included. */
  totalKB: number;
  totalCpu: number;
  /** Memory of all tab processes (each counted once). */
  tabsKB: number;
  /** The computer's physical memory, for context. */
  systemKB: number;
  processCount: number;
  jape: JapeGroup[];
  tabs: TabUsage[];
  /** wcIds asked about that aren't (or are no longer) a live tab. */
  missing: number[];
  processes: TabProcess[];
}

const GROUP_LABEL: Record<JapeGroupId, string> = {
  browser: 'Main process',
  gpu: 'Graphics (GPU)',
  utility: 'Network, audio & services',
  interface: 'Jape interface',
  other: 'Other pages (web panels, sign-in)',
};

const num = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0);

/** wcIds from the panel: positive integers, no duplicates, at most `max`. */
export function cleanWcIds(value: unknown, max = 500): number[] {
  if (!Array.isArray(value)) return [];
  const out = new Set<number>();
  for (const v of value) {
    if (out.size >= max) break;
    if (typeof v === 'number' && Number.isSafeInteger(v) && v > 0) out.add(v);
  }
  return [...out];
}

export function buildSnapshot(input: { metrics: readonly MetricInput[]; tabs: readonly TabProcesses[]; missing?: readonly number[]; uiPid: number | null; systemKB: number; at: number }): PerfSnapshot {
  const byPid = new Map<number, MetricInput>();
  for (const m of input.metrics) if (m && Number.isSafeInteger(m.pid) && m.pid > 0) byPid.set(m.pid, m);

  // Which tabs use each process.
  const owners = new Map<number, number[]>();
  const tabs = input.tabs.filter((t) => byPid.has(t.mainPid));
  const missing = [...(input.missing ?? []), ...input.tabs.filter((t) => !byPid.has(t.mainPid)).map((t) => t.wcId)];
  for (const t of tabs) {
    for (const pid of new Set([t.mainPid, ...t.pids])) {
      if (!byPid.has(pid)) continue;
      const list = owners.get(pid) ?? [];
      list.push(t.wcId);
      owners.set(pid, list);
    }
  }
  const mem = (pid: number) => num(byPid.get(pid)?.memory?.workingSetSize);
  const cpu = (pid: number) => num(byPid.get(pid)?.cpu?.percentCPUUsage);

  const usage: TabUsage[] = tabs.map((t) => {
    const pids = [...new Set([t.mainPid, ...t.pids])].filter((p) => byPid.has(p));
    return {
      wcId: t.wcId,
      memoryKB: pids.reduce((s, p) => s + mem(p), 0),
      exclusiveKB: pids.filter((p) => owners.get(p)!.length === 1).reduce((s, p) => s + mem(p), 0),
      cpu: pids.reduce((s, p) => s + cpu(p), 0),
      pids,
      sharedWith: (owners.get(t.mainPid)?.length ?? 1) - 1,
    };
  });
  usage.sort((a, b) => b.memoryKB - a.memoryKB || b.cpu - a.cpu || a.wcId - b.wcId);

  const groups = new Map<JapeGroupId, JapeGroup>();
  const add = (id: JapeGroupId, m: MetricInput) => {
    const g = groups.get(id) ?? { id, label: GROUP_LABEL[id], memoryKB: 0, cpu: 0, processes: 0 };
    g.memoryKB += num(m.memory?.workingSetSize);
    g.cpu += num(m.cpu?.percentCPUUsage);
    g.processes++;
    groups.set(id, g);
  };
  let totalKB = 0;
  let totalCpu = 0;
  for (const m of byPid.values()) {
    totalKB += mem(m.pid);
    totalCpu += cpu(m.pid);
    if (owners.has(m.pid)) continue;
    if (m.type === 'Browser') add('browser', m);
    else if (m.type === 'GPU') add('gpu', m);
    else if (m.pid === input.uiPid) add('interface', m);
    else if (m.type === 'Tab') add('other', m);
    else add('utility', m);
  }
  const order: JapeGroupId[] = ['browser', 'gpu', 'interface', 'utility', 'other'];
  const processes: TabProcess[] = [...owners].map(([pid, wcIds]) => ({ pid, memoryKB: mem(pid), cpu: cpu(pid), wcIds: [...wcIds] }));

  return {
    at: input.at,
    totalKB,
    totalCpu,
    tabsKB: processes.reduce((s, p) => s + p.memoryKB, 0),
    systemKB: num(input.systemKB),
    processCount: byPid.size,
    jape: order.map((id) => groups.get(id)).filter((g): g is JapeGroup => !!g),
    tabs: usage,
    missing: [...new Set(missing)],
    processes,
  };
}

/**
 * About how much memory sleeping these tabs frees: the processes that only they use. A process
 * shared with a tab that stays awake keeps running, so it doesn't count.
 */
export function estimateFreed(snapshot: Pick<PerfSnapshot, 'processes'> | null | undefined, sleeping: Iterable<number>): number {
  if (!snapshot) return 0;
  const set = new Set(sleeping);
  if (!set.size) return 0;
  return snapshot.processes.filter((p) => p.wcIds.length > 0 && p.wcIds.every((id) => set.has(id))).reduce((s, p) => s + p.memoryKB, 0);
}

/** "820 KB", "64 MB", "1.2 GB" (from kilobytes; binary units, as Activity Monitor does). */
export function formatMemory(kb: number | null | undefined): string {
  if (typeof kb !== 'number' || !Number.isFinite(kb) || kb <= 0) return '0 MB';
  if (kb < 1024) return `${Math.round(kb)} KB`;
  const mb = kb / 1024;
  if (mb < 10) return `${mb.toFixed(1)} MB`;
  if (mb < 1024) return `${Math.round(mb)} MB`;
  const gb = mb / 1024;
  return `${gb < 10 ? gb.toFixed(1) : Math.round(gb)} GB`;
}

/** "0%", "<1%", "3.4%", "120%" (one core = 100%, like Activity Monitor). */
export function formatCpu(pct: number | null | undefined): string {
  if (typeof pct !== 'number' || !Number.isFinite(pct) || pct <= 0) return '0%';
  if (pct < 0.95) return pct < 0.1 ? '0%' : '<1%';
  if (pct < 10) return `${pct.toFixed(1)}%`;
  return `${Math.round(pct)}%`;
}

/** "Shared with 1 other tab" / "Shared with 2 other tabs"; empty when not shared. */
export function sharedText(n: number): string {
  if (!(n > 0)) return '';
  return `Shared with ${n} other tab${n === 1 ? '' : 's'}`;
}

/** Share of `part` in `whole` as a 0–100 number for bars (never NaN). */
export function percentOf(part: number, whole: number): number {
  if (!(whole > 0) || !(part > 0)) return 0;
  return Math.min(100, (part / whole) * 100);
}
