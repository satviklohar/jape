import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Plus, RotateCcw, Target, X } from 'lucide-react';
import { onEvent } from '../../bridge';
import { ErrorNote, Modal, Spinner, toast } from '../../components';
import { useToolEvents } from '../tools';
import {
  DEFAULT_BLOCKLIST,
  EXTEND_MINUTES,
  MAX_MINUTES,
  MAX_REMAINING_MINUTES,
  MIN_MINUTES,
  clampMinutes,
  formatClock,
  formatMinutes,
  normalizeHost,
  type FocusSession,
  type FocusState,
} from '../../../focus/focus-logic';
import { errorMessage, focusApi } from './api';
import './focus.css';

// Focus sessions: block distracting sites for a while. The main process does the blocking (in
// every web session) and keeps time; this shows the start / status modal and the floating pill.

const PRESETS = [25, 50, 90] as const;
const DURATION_KEY = 'jape.focus.duration';
const MINUTE = 60_000;

const readDuration = (): string => {
  try {
    const saved = clampMinutes(localStorage.getItem(DURATION_KEY));
    return saved == null ? '25' : String(saved);
  } catch {
    return '25';
  }
};
const saveDuration = (value: string) => {
  try {
    localStorage.setItem(DURATION_KEY, value);
  } catch {
    // storage unavailable: the choice just isn't remembered
  }
};

/** Focus state from main, kept current by focus:changed pushes. */
function useFocusState() {
  const [state, setState] = useState<FocusState | null>(null);
  const [offset, setOffset] = useState(0); // main's clock minus ours
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const apply = useCallback((s: FocusState) => {
    setState(s);
    setOffset(s.now - Date.now());
    setError(null);
  }, []);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      apply(await focusApi.state());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [apply]);

  useEffect(() => {
    reload();
    return onEvent<FocusState>('focus:changed', apply);
  }, [reload, apply]);

  return { state, offset, error, loading, reload, apply };
}

/** The current time (on main's clock), updated every second while `active`. */
function useNow(active: boolean, offset: number): number {
  const [now, setNow] = useState(() => Date.now() + offset);
  useEffect(() => {
    setNow(Date.now() + offset);
    if (!active) return;
    const t = setInterval(() => setNow(Date.now() + offset), 1000);
    return () => clearInterval(t);
  }, [active, offset]);
  return now;
}

const endsAtLabel = (time: number) => new Date(time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

export function FocusTool() {
  const { state, offset, error, loading, reload, apply } = useFocusState();
  const [open, setOpen] = useState(false);
  const session = state?.session ?? null;
  const now = useNow(!!session, offset);
  const left = session ? Math.max(0, session.endsAt - now) : 0;

  useToolEvents(
    'focus',
    useCallback(() => {
      setOpen(true);
      reload();
    }, [reload]),
  );

  // When the countdown reaches zero, ask main (which ends the session if it hasn't already).
  const nudged = useRef<number | null>(null);
  useEffect(() => {
    if (!session || left > 0 || nudged.current === session.endsAt) return;
    nudged.current = session.endsAt;
    const t = setTimeout(reload, 1500);
    return () => clearTimeout(t);
  }, [session, left, reload]);

  // Keep the sidebar's last tab clear of the pill (see focus.css).
  useEffect(() => {
    document.body.classList.toggle('jape-focus-on', !!session);
    return () => document.body.classList.remove('jape-focus-on');
  }, [session]);

  const close = useCallback(() => setOpen(false), []);

  return (
    <>
      {session && <FocusPill session={session} left={left} onOpen={() => setOpen(true)} />}
      {open &&
        (state && session ? (
          <FocusStatus key={session.startedAt} session={session} state={state} now={now} left={left} onClose={close} onState={apply} />
        ) : state ? (
          <FocusSetup state={state} onClose={close} onState={apply} />
        ) : (
          <Modal
            title="Focus session"
            onClose={close}
            footer={
              !loading && (
                <button className="wk-btn" onClick={reload}>
                  <RotateCcw size={14} /> Try again
                </button>
              )
            }
          >
            {loading ? (
              <div className="focus-loading">
                <Spinner label="Loading…" />
              </div>
            ) : (
              <ErrorNote error={error ?? 'Couldn’t load focus sessions.'} />
            )}
          </Modal>
        ))}
    </>
  );
}

// ---------- floating pill ----------

function FocusPill({ session, left, onOpen }: { session: FocusSession; left: number; onOpen: () => void }) {
  const total = Math.max(1, session.endsAt - session.startedAt);
  const done = Math.min(1, Math.max(0, 1 - left / total));
  const clock = left > 0 ? formatClock(left) : 'Finishing…';
  return (
    <button
      className="focus-pill"
      onClick={onOpen}
      title="Focus session — click for details"
      aria-label={`Focus session, ${left > 0 ? `${clock} left` : 'finishing'}. Show details.`}
    >
      <span className="focus-pill-dot" aria-hidden="true" />
      <span className="focus-pill-label">Focus</span>
      <span className="focus-pill-time">{clock}</span>
      <span className="focus-pill-bar" aria-hidden="true">
        <span style={{ width: `${done * 100}%` }} />
      </span>
    </button>
  );
}

// ---------- start ----------

function FocusSetup({ state, onClose, onState }: { state: FocusState; onClose: () => void; onState: (s: FocusState) => void }) {
  const [duration, setDuration] = useState<string>(readDuration);
  const [custom, setCustom] = useState<string>(() => (PRESETS.includes(Number(readDuration()) as never) ? '30' : readDuration()));
  const isCustom = !PRESETS.includes(Number(duration) as never);
  const minutes = clampMinutes(isCustom ? custom : duration);

  const [list, setList] = useState<string[]>(state.blocklist);
  const [site, setSite] = useState('');
  const [siteError, setSiteError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function saveList(next: string[]) {
    const before = list;
    setList(next);
    setSaving(true);
    try {
      setList(await focusApi.setBlocklist(next));
    } catch (err) {
      setList(before);
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  function addSite(e: FormEvent) {
    e.preventDefault();
    const host = normalizeHost(site);
    if (!host) {
      setSiteError(site.trim() ? 'Enter a site like youtube.com.' : null);
      return;
    }
    setSiteError(null);
    setSite('');
    if (list.includes(host)) {
      toast(`${host} is already on the list`);
      return;
    }
    saveList([...list, host]);
  }

  async function start() {
    if (minutes == null || !list.length) return;
    setStarting(true);
    setError(null);
    try {
      saveDuration(isCustom ? String(minutes) : duration);
      onState(await focusApi.start(minutes, list));
      toast(`Focus session started · ${formatMinutes(minutes)}`);
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      setStarting(false);
    }
  }

  const isDefault = list.length === DEFAULT_BLOCKLIST.length && DEFAULT_BLOCKLIST.every((h) => list.includes(h));

  const footer = (
    <>
      <span className="focus-today">
        Focused today: <strong>{formatMinutes(state.todayMinutes)}</strong>
      </span>
      <button className="wk-btn" onClick={onClose}>
        Cancel
      </button>
      <button className="wk-btn primary" onClick={start} disabled={starting || minutes == null || !list.length}>
        {starting ? <Spinner /> : <Target size={14} />} Start focus
      </button>
    </>
  );

  return (
    <Modal title="Start a focus session" onClose={onClose} footer={footer}>
      <div className="focus-stack">
        <p className="focus-lede">Block distracting sites in every tab, identity and private window until the timer runs out.</p>

        <div className="wk-field">
          <span className="wk-label">Length</span>
          <div className="focus-segmented" role="radiogroup" aria-label="Length">
            {PRESETS.map((p) => (
              <button
                key={p}
                role="radio"
                aria-checked={!isCustom && Number(duration) === p}
                className={!isCustom && Number(duration) === p ? 'on' : ''}
                onClick={() => setDuration(String(p))}
              >
                {p} min
              </button>
            ))}
            <button role="radio" aria-checked={isCustom} className={isCustom ? 'on' : ''} onClick={() => setDuration('custom')}>
              Custom
            </button>
          </div>
          {isCustom && (
            <div className="focus-custom">
              <input
                className="wk-input"
                type="number"
                min={MIN_MINUTES}
                max={MAX_MINUTES}
                step={5}
                value={custom}
                onChange={(e) => setCustom(e.target.value)}
                aria-label="Minutes"
                autoFocus
              />
              <span className="wk-muted">minutes</span>
              {minutes == null && (
                <span className="focus-invalid">
                  Between {MIN_MINUTES} and {MAX_MINUTES}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="wk-field">
          <div className="focus-list-head">
            <span className="wk-label">
              Sites to block <span className="wk-count">{list.length}</span>
            </span>
            {saving ? (
              <Spinner />
            ) : (
              !isDefault && (
                <button className="wk-btn ghost small" onClick={() => saveList([...DEFAULT_BLOCKLIST])} title="Use the suggested list">
                  <RotateCcw size={12} /> Reset
                </button>
              )
            )}
          </div>
          {list.length ? (
            <ul className="focus-sites" aria-label="Sites to block">
              {list.map((host) => (
                <li key={host}>
                  <span>{host}</span>
                  <button
                    className="focus-chip-x"
                    onClick={() => saveList(list.filter((h) => h !== host))}
                    aria-label={`Remove ${host}`}
                    title={`Remove ${host}`}
                    disabled={saving}
                  >
                    <X size={12} />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="wk-note focus-flat">No sites yet. Add the ones that pull you away — subdomains (like m.youtube.com) are blocked too.</p>
          )}
          <form className="focus-add" onSubmit={addSite}>
            <input
              className="wk-input"
              value={site}
              onChange={(e) => {
                setSite(e.target.value);
                setSiteError(null);
              }}
              placeholder="Add a site, e.g. news.ycombinator.com"
              aria-label="Add a site to block"
              spellCheck={false}
              autoCapitalize="off"
            />
            <button className="wk-btn" type="submit" disabled={!site.trim()}>
              <Plus size={14} /> Add
            </button>
          </form>
          {siteError && <small className="focus-invalid">{siteError}</small>}
        </div>

        <ErrorNote error={error} />
      </div>
    </Modal>
  );
}

// ---------- running ----------

function FocusStatus({
  session,
  state,
  now,
  left,
  onClose,
  onState,
}: {
  session: FocusSession;
  state: FocusState;
  now: number;
  left: number;
  onClose: () => void;
  onState: (s: FocusState) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState<'extend' | 'end' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const elapsed = Math.max(0, Math.floor((Math.min(now, session.endsAt) - session.startedAt) / MINUTE));
  const canExtend = left > 0 && left + EXTEND_MINUTES * MINUTE <= MAX_REMAINING_MINUTES * MINUTE + MINUTE;
  const total = Math.max(1, session.endsAt - session.startedAt);
  const done = Math.min(1, 1 - left / total);
  const shown = useMemo(() => session.blocklist.slice(0, 12), [session.blocklist]);

  async function extend() {
    setBusy('extend');
    setError(null);
    try {
      onState(await focusApi.extend());
      toast(`Added ${EXTEND_MINUTES} minutes`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function end() {
    setBusy('end');
    setError(null);
    try {
      const { state: next, minutes } = await focusApi.end();
      onState(next);
      toast(minutes > 0 ? `Focus session ended · ${formatMinutes(minutes)} focused` : 'Focus session ended');
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(null);
    }
  }

  const footer = confirming ? (
    <>
      <button className="wk-btn" onClick={() => setConfirming(false)} disabled={busy === 'end'} autoFocus>
        Keep focusing
      </button>
      <button className="wk-btn primary focus-danger" onClick={end} disabled={busy === 'end'}>
        {busy === 'end' && <Spinner />} End session
      </button>
    </>
  ) : (
    <>
      <button className="wk-btn" onClick={extend} disabled={!!busy || !canExtend} title={canExtend ? `Add ${EXTEND_MINUTES} minutes` : 'This session can’t get any longer'}>
        {busy === 'extend' ? <Spinner /> : <Plus size={14} />} {EXTEND_MINUTES} min
      </button>
      <button className="wk-btn danger" onClick={() => setConfirming(true)} disabled={!!busy || left <= 0}>
        End session
      </button>
    </>
  );

  return (
    <Modal title="Focus session" onClose={onClose} footer={footer}>
      <div className="focus-stack">
        <div className="focus-clock">
          <span className="focus-clock-time">{left > 0 ? formatClock(left) : '00:00'}</span>
          <span className="wk-muted">{left > 0 ? `left · ends at ${endsAtLabel(session.endsAt)}` : 'Finishing up…'}</span>
          <span className="focus-progress" aria-hidden="true">
            <span style={{ width: `${done * 100}%` }} />
          </span>
        </div>

        <div className="wk-grid two">
          <div className="wk-stat">
            <span>This session</span>
            <strong>{formatMinutes(elapsed)}</strong>
          </div>
          <div className="wk-stat">
            <span>Focused today</span>
            <strong>{formatMinutes(state.todayMinutes + elapsed)}</strong>
          </div>
        </div>

        <div className="wk-field">
          <span className="wk-label">
            Blocking <span className="wk-count">{session.blocklist.length}</span>
          </span>
          <ul className="focus-sites readonly" aria-label="Blocked sites">
            {shown.map((host) => (
              <li key={host}>
                <span>{host}</span>
              </li>
            ))}
            {session.blocklist.length > shown.length && (
              <li className="more">
                <span>+{session.blocklist.length - shown.length} more</span>
              </li>
            )}
          </ul>
        </div>

        {confirming && (
          <div className="focus-confirm" role="alert">
            <strong>End this session early?</strong>
            <p className="wk-muted">{elapsed > 0 ? `${formatMinutes(elapsed)} will count toward today.` : 'Less than a minute has passed, so nothing will be counted.'}</p>
          </div>
        )}
        <ErrorNote error={error} />
      </div>
    </Modal>
  );
}
