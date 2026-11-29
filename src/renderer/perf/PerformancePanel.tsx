import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Cpu, Gauge, Layers, Lock, Moon, RotateCw, Volume2, X } from 'lucide-react';
import { browser, invoke, type TabInfo } from '../bridge';
import { EmptyState, ErrorNote, Spinner, toast } from '../components';
import { useToolEvents } from '../tools/tools';
import { estimateFreed, formatCpu, formatMemory, percentOf, sharedText, type PerfSnapshot, type TabUsage } from '../../perf/perf-logic';
import './perf.css';

// Performance: a drawer on the right (like Web panels) rather than a modal, so the page stays
// visible and usable while you look at what each tab costs — "Go to tab" and "Sleep" act on the
// browser behind it without closing the panel. Refreshes every 2 seconds while open; nothing runs
// while it's closed.

const REFRESH_MS = 2000;
const SLEEP_OPTIONS = [5, 10, 30, 60] as const;

function errorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? 'Something went wrong.');
  return raw.replace(/^Error invoking remote method '[^']+':\s*/, '').replace(/^Error:\s*/, '');
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

interface Row {
  tab: TabInfo;
  usage: TabUsage | null;
}

/** Awake tabs first (most memory on top), then sleeping ones by when they were last used. */
function rowsFor(tabs: TabInfo[], snapshot: PerfSnapshot | null): Row[] {
  const byWc = new Map((snapshot?.tabs ?? []).map((u) => [u.wcId, u]));
  const rows = tabs.map((tab) => ({ tab, usage: tab.awake && tab.wcId != null ? (byWc.get(tab.wcId) ?? null) : null }));
  return rows.sort((a, b) => {
    const aw = a.tab.awake ? 1 : 0;
    const bw = b.tab.awake ? 1 : 0;
    if (aw !== bw) return bw - aw;
    const m = (b.usage?.memoryKB ?? -1) - (a.usage?.memoryKB ?? -1);
    return m || (b.tab.lastActive ?? 0) - (a.tab.lastActive ?? 0);
  });
}

/** Tabs "Sleep inactive tabs" would put to sleep (mirrors the browser: not the active one, not playing sound). */
const sleepCandidates = (tabs: TabInfo[]) => tabs.filter((t) => t.awake && !t.active && !t.audible && t.wcId != null);

export function PerformancePanel() {
  const [open, setOpen] = useState(false);
  const [tabs, setTabs] = useState<TabInfo[]>([]);
  const [snapshot, setSnapshot] = useState<PerfSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [settings, setSettings] = useState<{ autoSleep: boolean; sleepAfterMinutes: number }>({ autoSleep: true, sleepAfterMinutes: 10 });
  const [savingSetting, setSavingSetting] = useState(false);
  const busy = useRef(false);
  const panel = useRef<HTMLElement>(null);

  useToolEvents(
    'performance',
    useCallback(() => setOpen((o) => !o), []),
  );
  // Web panels open in the same place: opening them closes this drawer.
  useToolEvents(
    'panels',
    useCallback(() => setOpen(false), []),
  );

  const refresh = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const list = browser().openTabs();
      setTabs(list);
      const wcIds = list.filter((t) => t.awake && t.wcId != null).map((t) => t.wcId as number);
      setSnapshot(await invoke<PerfSnapshot>('perf:snapshot', wcIds));
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      busy.current = false;
    }
  }, []);

  // Poll only while open (and the window is visible).
  useEffect(() => {
    if (!open) return;
    const s = browser().settings();
    setSettings({ autoSleep: s.autoSleep !== false, sleepAfterMinutes: Number(s.sleepAfterMinutes) || 10 });
    refresh();
    const timer = setInterval(() => {
      if (!document.hidden) refresh();
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [open, refresh]);

  useEffect(() => {
    if (open) panel.current?.focus();
    else {
      // Next time it opens, start from a fresh reading rather than a stale one.
      setSnapshot(null);
      setError(null);
    }
  }, [open]);

  async function saveSetting(patch: { autoSleep?: boolean; sleepAfterMinutes?: number }) {
    const before = settings;
    setSettings((s) => ({ ...s, ...patch }));
    setSavingSetting(true);
    try {
      const next = await browser().setSetting(patch);
      setSettings({ autoSleep: next.autoSleep !== false, sleepAfterMinutes: Number(next.sleepAfterMinutes) || 10 });
    } catch (err) {
      setSettings(before);
      toast(`Couldn’t save: ${errorMessage(err)}`);
    } finally {
      setSavingSetting(false);
    }
  }

  const sleepOne = (row: Row) => {
    browser().sleepTab(row.tab.id);
    toast(`“${row.tab.title || hostOf(row.tab.url)}” is asleep${row.usage?.exclusiveKB ? ` · about ${formatMemory(row.usage.exclusiveKB)} freed` : ''}`);
    refresh();
  };

  const candidates = sleepCandidates(tabs);
  const freed = estimateFreed(snapshot, candidates.map((t) => t.wcId as number));
  const sleepInactive = () => {
    const n = browser().sleepInactiveTabs();
    toast(n ? `Put ${n} tab${n === 1 ? '' : 's'} to sleep${freed ? ` · about ${formatMemory(freed)} freed` : ''}` : 'No inactive tabs to put to sleep');
    refresh();
  };

  const rows = rowsFor(tabs, snapshot);
  const awake = tabs.filter((t) => t.awake).length;
  const japeKB = snapshot ? snapshot.totalKB - snapshot.tabsKB : 0;

  return (
    <aside
      ref={panel}
      className={`pf-drawer ${open ? '' : 'closed'}`}
      aria-label="Performance"
      aria-hidden={!open}
      inert={!open}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          setOpen(false);
        }
      }}
    >
      <header className="pf-head">
        <span className="pf-head-icon">
          <Gauge size={15} />
        </span>
        <div className="pf-head-title">
          <strong>Performance</strong>
          <small>{error && snapshot ? 'Reading paused — retrying' : 'Memory and CPU · updates every 2 seconds'}</small>
        </div>
        <button className="wk-btn ghost icon" onClick={() => setOpen(false)} title="Close (Esc)" aria-label="Close performance">
          <X size={15} />
        </button>
      </header>

      {!open ? null : !snapshot ? (
        <div className="pf-state">
          {error ? (
            <>
              <ErrorNote error={`Couldn’t read memory use: ${error}`} />
              <button className="wk-btn" onClick={refresh}>
                <RotateCw size={14} /> Try again
              </button>
            </>
          ) : (
            <Spinner label="Measuring…" />
          )}
        </div>
      ) : (
        <div className="pf-body">
          {/* ---------- total ---------- */}
          <section className="pf-summary">
            <span className="pf-label">Jape is using</span>
            <div className="pf-total">
              <strong>{formatMemory(snapshot.totalKB)}</strong>
              {snapshot.systemKB > 0 && <span>of {formatMemory(snapshot.systemKB)} memory</span>}
            </div>
            <div className="pf-bar" role="img" aria-label={`Tabs ${formatMemory(snapshot.tabsKB)}, Jape itself ${formatMemory(japeKB)}`}>
              <span className="tabs" style={{ width: `${percentOf(snapshot.tabsKB, snapshot.systemKB || snapshot.totalKB)}%` }} />
              <span className="jape" style={{ width: `${percentOf(japeKB, snapshot.systemKB || snapshot.totalKB)}%` }} />
            </div>
            <div className="pf-legend">
              <span>
                <i className="tabs" /> Tabs {formatMemory(snapshot.tabsKB)}
              </span>
              <span>
                <i className="jape" /> Jape itself {formatMemory(japeKB)}
              </span>
              <span className="pf-cpu" title="One fully busy processor core is 100%">
                <Cpu size={12} /> {formatCpu(snapshot.totalCpu)} CPU
              </span>
            </div>
          </section>

          {/* ---------- sleep inactive ---------- */}
          <section className="pf-sleep-all">
            <div>
              <strong>Sleep inactive tabs</strong>
              <small>
                {candidates.length
                  ? `${candidates.length} tab${candidates.length === 1 ? '' : 's'} · frees about ${formatMemory(freed)}`
                  : awake > 1
                    ? 'Nothing to sleep — the other awake tabs are playing sound'
                    : 'Only the tab you’re on is awake'}
              </small>
            </div>
            <button className="wk-btn" onClick={sleepInactive} disabled={!candidates.length}>
              <Moon size={14} /> Sleep
            </button>
          </section>

          {/* ---------- tabs ---------- */}
          <section className="pf-section">
            <h3>
              Tabs <span className="wk-count">{tabs.length}</span>
              <span className="wk-spacer" />
              <small>{awake} awake</small>
            </h3>
            {rows.length === 0 ? (
              <EmptyState icon={Layers} title="No web pages open" text="Open a site and it shows up here with its memory and CPU use." />
            ) : (
              <ul className="pf-list">
                {rows.map((row) => (
                  <TabRow key={row.tab.id} row={row} onSleep={() => sleepOne(row)} onGo={() => browser().activateTab(row.tab.id)} />
                ))}
              </ul>
            )}
          </section>

          {/* ---------- Jape itself ---------- */}
          <section className="pf-section">
            <h3>
              Jape itself
              <span className="wk-spacer" />
              <small>{formatMemory(japeKB)}</small>
            </h3>
            <ul className="pf-groups">
              {snapshot.jape.map((g) => (
                <li key={g.id}>
                  <span className="pf-group-name">
                    {g.label}
                    {g.processes > 1 && <small> · {g.processes} processes</small>}
                  </span>
                  <span className="pf-num">{formatMemory(g.memoryKB)}</span>
                  <span className="pf-num pf-num-cpu">{formatCpu(g.cpu)}</span>
                </li>
              ))}
            </ul>
          </section>

          {/* ---------- memory saver ---------- */}
          <section className="pf-section">
            <h3>Memory saver</h3>
            <div className="pf-setting">
              <label className="pf-switch">
                <input type="checkbox" role="switch" checked={settings.autoSleep} onChange={(e) => saveSetting({ autoSleep: e.target.checked })} disabled={savingSetting} />
                <span className="pf-switch-track" aria-hidden="true" />
                <span>
                  <strong>Put unused tabs to sleep</strong>
                  <small>Sleeping tabs free their memory and reload when you open them. Tabs playing sound stay awake.</small>
                </span>
              </label>
              <label className={`pf-after ${settings.autoSleep ? '' : 'off'}`}>
                <span>After</span>
                <select
                  className="wk-select"
                  value={settings.sleepAfterMinutes}
                  onChange={(e) => saveSetting({ sleepAfterMinutes: Number(e.target.value) })}
                  disabled={!settings.autoSleep || savingSetting}
                  aria-label="Sleep tabs after"
                >
                  {SLEEP_OPTIONS.map((m) => (
                    <option key={m} value={m}>
                      {m === 60 ? '1 hour' : `${m} minutes`}
                    </option>
                  ))}
                </select>
                <span>unused</span>
              </label>
            </div>
          </section>

          <p className="pf-foot">Figures are what macOS reports as in use (like Activity Monitor). Tabs from the same site can share one process; such tabs are marked.</p>
        </div>
      )}
    </aside>
  );
}

function TabRow({ row, onSleep, onGo }: { row: Row; onSleep: () => void; onGo: () => void }) {
  const { tab, usage } = row;
  const shared = usage ? sharedText(usage.sharedWith) : '';
  const host = hostOf(tab.url);
  const status = !tab.awake ? 'Sleeping' : !usage ? 'Measuring…' : null;
  return (
    <li className={`pf-tab ${tab.awake ? '' : 'asleep'} ${tab.active ? 'active' : ''}`}>
      <TabIcon url={tab.url} isPrivate={!!tab.private} asleep={!tab.awake} />
      <div className="pf-tab-text">
        <strong title={tab.title}>{tab.title || host}</strong>
        <small>
          {tab.active && <span className="pf-chip">This tab</span>}
          {tab.private && (
            <span className="pf-chip" title="Private tab">
              <Lock size={10} /> Private
            </span>
          )}
          {tab.audible && (
            <span className="pf-chip sound" title="Playing sound">
              <Volume2 size={11} /> Sound
            </span>
          )}
          {status && <span className={status === 'Sleeping' ? 'pf-chip sleep' : ''}>{status === 'Sleeping' ? <Moon size={10} /> : null}{status}</span>}
          {shared && (
            <span className="pf-shared" title="With site isolation, tabs from the same site can run in one process. The figure is for the whole process, so it counts memory these tabs share.">
              {shared}
            </span>
          )}
          {!status && !shared && !tab.active && !tab.private && !tab.audible && <span>{host}</span>}
        </small>
      </div>
      <div className="pf-tab-nums">
        <span className="pf-num">{usage ? formatMemory(usage.memoryKB) : '—'}</span>
        <span className="pf-num pf-num-cpu">{usage ? formatCpu(usage.cpu) : ''}</span>
      </div>
      <div className="pf-tab-actions">
        {tab.awake && !tab.active && (
          <button className="wk-btn ghost icon" onClick={onSleep} title={usage?.exclusiveKB ? `Sleep · frees about ${formatMemory(usage.exclusiveKB)}` : 'Sleep this tab'} aria-label={`Sleep ${tab.title}`}>
            <Moon size={14} />
          </button>
        )}
        <button className="wk-btn ghost icon" onClick={onGo} title="Go to tab" aria-label={`Go to ${tab.title}`}>
          <ArrowUpRight size={14} />
        </button>
      </div>
    </li>
  );
}

const LETTER_COLORS = ['#5b6cf0', '#0e9f6e', '#d97706', '#db2777', '#0891b2', '#7c3aed', '#dc2626', '#4b5563'];

/** The site's icon (Google's favicon service, as Web panels uses); private tabs get a letter so nothing is looked up. */
function TabIcon({ url, isPrivate, asleep }: { url: string; isPrivate: boolean; asleep: boolean }) {
  const [failed, setFailed] = useState(false);
  const host = hostOf(url);
  if (isPrivate || failed || !host) {
    const letter = (host[0] ?? '?').toUpperCase();
    const color = LETTER_COLORS[[...host].reduce((s, c) => s + c.charCodeAt(0), 0) % LETTER_COLORS.length];
    return (
      <span className={`pf-icon pf-letter ${asleep ? 'asleep' : ''}`} style={{ background: color }} aria-hidden="true">
        {letter}
      </span>
    );
  }
  return (
    <img
      className={`pf-icon ${asleep ? 'asleep' : ''}`}
      src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`}
      alt=""
      width={20}
      height={20}
      onError={() => setFailed(true)}
    />
  );
}
