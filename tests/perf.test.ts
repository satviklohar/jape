import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { getAppMetrics: () => [] },
  webContents: { fromId: () => undefined },
}));

import { buildSnapshot, cleanWcIds, estimateFreed, formatCpu, formatMemory, percentOf, sharedText, type MetricInput } from '../src/perf/perf-logic';
import { createPerformance } from '../src/perf/perf-ipc';

const MB = 1024; // metrics are in KB
const metric = (pid: number, type: string, mb: number, cpu = 0): MetricInput => ({ pid, type, memory: { workingSetSize: mb * MB }, cpu: { percentCPUUsage: cpu } });

const METRICS = [
  metric(1, 'Browser', 150, 2),
  metric(2, 'GPU', 120, 5),
  metric(3, 'Utility', 30),
  metric(4, 'Utility', 20, 1),
  metric(10, 'Tab', 90, 1), // Jape's interface
  metric(20, 'Tab', 300, 12), // tab A + tab B (same site)
  metric(21, 'Tab', 200, 3), // tab C
  metric(22, 'Tab', 50), // an iframe process of tab C
  metric(30, 'Tab', 80), // a web panel (not a tab)
];

describe('metrics → tabs', () => {
  const snap = () =>
    buildSnapshot({
      metrics: METRICS,
      tabs: [
        { wcId: 101, mainPid: 20, pids: [20] },
        { wcId: 102, mainPid: 20, pids: [20] },
        { wcId: 103, mainPid: 21, pids: [21, 22] },
        { wcId: 104, mainPid: 99, pids: [99] }, // its process already ended
      ],
      missing: [105],
      uiPid: 10,
      systemKB: 8 * 1024 * MB,
      at: 123,
    });

  it('maps processes to tabs, sorted by memory, with shared processes marked', () => {
    const s = snap();
    expect(s.tabs.map((t) => [t.wcId, t.memoryKB / MB, t.exclusiveKB / MB, t.sharedWith])).toEqual([
      [101, 300, 0, 1],
      [102, 300, 0, 1],
      [103, 250, 250, 0], // its own page + its iframe process
    ]);
    expect(s.tabs[2].cpu).toBe(3);
    expect(s.missing.sort()).toEqual([104, 105]);
  });

  it('counts everything once in the totals and splits out Jape itself', () => {
    const s = snap();
    expect(s.totalKB / MB).toBe(1040);
    expect(s.tabsKB / MB).toBe(550);
    expect(s.totalCpu).toBe(24);
    expect(s.processCount).toBe(9);
    expect(s.systemKB).toBe(8 * 1024 * MB);
    expect(s.jape.map((g) => [g.id, g.memoryKB / MB, g.processes])).toEqual([
      ['browser', 150, 1],
      ['gpu', 120, 1],
      ['interface', 90, 1],
      ['utility', 50, 2],
      ['other', 80, 1],
    ]);
    expect(s.jape.reduce((sum, g) => sum + g.memoryKB, 0)).toBe(s.totalKB - s.tabsKB);
  });

  it('estimates what sleeping frees: only processes no awake tab still uses', () => {
    const s = snap();
    expect(estimateFreed(s, [101])).toBe(0); // tab B keeps the shared process alive
    expect(estimateFreed(s, [101, 102]) / MB).toBe(300);
    expect(estimateFreed(s, [101, 102, 103]) / MB).toBe(550);
    expect(estimateFreed(s, [])).toBe(0);
    expect(estimateFreed(null, [101])).toBe(0);
  });

  it('copes with junk metrics and no tabs', () => {
    const s = buildSnapshot({
      metrics: [metric(1, 'Browser', 100), { pid: -1, type: 'Tab', memory: { workingSetSize: 5 }, cpu: { percentCPUUsage: 1 } }, { pid: 2, type: 'GPU', memory: { workingSetSize: NaN }, cpu: { percentCPUUsage: -3 } } as MetricInput],
      tabs: [],
      uiPid: null,
      systemKB: 0,
      at: 0,
    });
    expect(s.totalKB).toBe(100 * MB);
    expect(s.totalCpu).toBe(0);
    expect(s.tabs).toEqual([]);
    expect(s.tabsKB).toBe(0);
  });
});

describe('validating what the panel asks about', () => {
  it('keeps positive integer wcIds only, without duplicates, capped', () => {
    expect(cleanWcIds([3, 3, '4', -1, 0, 1.5, NaN, null, 7])).toEqual([3, 7]);
    expect(cleanWcIds('1,2')).toEqual([]);
    expect(cleanWcIds(undefined)).toEqual([]);
    expect(cleanWcIds(Array.from({ length: 900 }, (_, i) => i + 1))).toHaveLength(500);
  });

  function fakeWc(id: number, over: { type?: string; pid?: number; destroyed?: boolean; web?: boolean; frames?: number[] } = {}) {
    return {
      id,
      web: over.web ?? true,
      isDestroyed: () => !!over.destroyed,
      getType: () => over.type ?? 'webview',
      getOSProcessId: () => over.pid ?? 20,
      mainFrame: { framesInSubtree: (over.frames ?? [over.pid ?? 20]).map((p) => ({ osProcessId: p })) },
    };
  }

  it('only measures live webview tabs in web sessions', () => {
    const wcs = new Map<number, ReturnType<typeof fakeWc>>([
      [101, fakeWc(101, { pid: 20 })],
      [103, fakeWc(103, { pid: 21, frames: [21, 22, 0] })],
      [200, fakeWc(200, { type: 'window' })], // Jape's UI
      [201, fakeWc(201, { web: false })], // a webview outside the web sessions
      [202, fakeWc(202, { destroyed: true })],
      [203, fakeWc(203, { pid: 0 })], // no process yet
    ]);
    const perf = createPerformance({
      metrics: () => METRICS,
      fromId: (id) => (wcs.get(id) as never) ?? null,
      isWebSession: (wc) => (wc as unknown as { web: boolean }).web,
      ui: () => ({ isDestroyed: () => false, getOSProcessId: () => 10 }) as never,
      systemKB: () => 8 * 1024 * MB,
      now: () => 5,
    });
    expect(perf.tabProcesses(103)).toEqual({ wcId: 103, mainPid: 21, pids: [21, 22] });
    const s = perf.snapshot([101, 103, 200, 201, 202, 203, 999, 'x']);
    expect(s.tabs.map((t) => t.wcId).sort()).toEqual([101, 103]);
    expect(s.missing.sort((a, b) => a - b)).toEqual([200, 201, 202, 203, 999]);
    expect(s.tabs.find((t) => t.wcId === 101)!.sharedWith).toBe(0);
    expect(s.jape.find((g) => g.id === 'interface')!.memoryKB).toBe(90 * MB);
    expect(s.at).toBe(5);
    expect(perf.snapshot('nonsense').tabs).toEqual([]);
  });
});

describe('formatting', () => {
  it('formats memory from kilobytes', () => {
    expect(formatMemory(0)).toBe('0 MB');
    expect(formatMemory(-5)).toBe('0 MB');
    expect(formatMemory(undefined)).toBe('0 MB');
    expect(formatMemory(820)).toBe('820 KB');
    expect(formatMemory(5.25 * MB)).toBe('5.3 MB');
    expect(formatMemory(64 * MB)).toBe('64 MB');
    expect(formatMemory(1.24 * 1024 * MB)).toBe('1.2 GB');
    expect(formatMemory(16 * 1024 * MB)).toBe('16 GB');
  });

  it('formats CPU like Activity Monitor', () => {
    expect(formatCpu(0)).toBe('0%');
    expect(formatCpu(0.05)).toBe('0%');
    expect(formatCpu(0.5)).toBe('<1%');
    expect(formatCpu(3.42)).toBe('3.4%');
    expect(formatCpu(120.4)).toBe('120%');
    expect(formatCpu(NaN)).toBe('0%');
  });

  it('describes shared processes honestly', () => {
    expect(sharedText(0)).toBe('');
    expect(sharedText(1)).toBe('Shared with 1 other tab');
    expect(sharedText(2)).toBe('Shared with 2 other tabs');
  });

  it('computes bar widths safely', () => {
    expect(percentOf(1, 4)).toBe(25);
    expect(percentOf(5, 0)).toBe(0);
    expect(percentOf(9, 4)).toBe(100);
  });
});
