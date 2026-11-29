// Focus session state kept in kv, so a session survives restarts. No Electron imports: the IPC
// module (focus-ipc.ts) adds the timers, page blocking and notification around it.
import type { KeyValueStore } from '../database/kv';
import {
  DEFAULT_BLOCKLIST,
  EXTEND_MINUTES,
  addFocusedMinutes,
  dayKey,
  extendSession,
  focusedMinutes,
  isOver,
  restoreSession,
  sanitizeBlocklist,
  sanitizeStats,
  startSession,
  totalMinutes,
  type FocusSession,
  type FocusState,
} from './focus-logic';

export type { FocusState };

export const SESSION_KEY = 'focus.session';
export const BLOCKLIST_KEY = 'focus.blocklist';
export const STATS_KEY = 'focus.stats';

export interface EndedSession {
  session: FocusSession;
  minutes: number;
  /** True when it ran to its end time; false when ended early. */
  completed: boolean;
}

export function createFocusStore(kv: KeyValueStore, clock: { now: () => number } = { now: Date.now }) {
  let current: FocusSession | null = null;

  function record(session: FocusSession, endedAt: number, completed: boolean): EndedSession {
    const minutes = completed ? totalMinutes(session) : focusedMinutes(session, endedAt);
    kv.set(STATS_KEY, addFocusedMinutes(sanitizeStats(kv.get(STATS_KEY, {})), dayKey(Math.min(endedAt, session.endsAt)), minutes));
    kv.delete(SESSION_KEY);
    current = null;
    return { session, minutes, completed };
  }

  /** Reads the saved session (call once at startup). A session that ended while Jape was closed is recorded. */
  function restore(): EndedSession | null {
    const { running, ended } = restoreSession(kv.get<unknown>(SESSION_KEY, null), clock.now());
    current = running;
    if (ended) return record(ended, ended.endsAt, true);
    if (!running) kv.delete(SESSION_KEY);
    return null;
  }

  function blocklist(): string[] {
    const saved = kv.get<unknown>(BLOCKLIST_KEY, null);
    return saved == null ? [...DEFAULT_BLOCKLIST] : sanitizeBlocklist(saved);
  }

  /** The running session, or null. Never returns a session whose time is up (see expire()). */
  const running = (): FocusSession | null => (current && !isOver(current, clock.now()) ? current : null);

  return {
    restore,
    current: running,
    state(): FocusState {
      const today = sanitizeStats(kv.get(STATS_KEY, {}))[dayKey(clock.now())] ?? 0;
      return { session: running(), blocklist: blocklist(), todayMinutes: today, now: clock.now() };
    },
    blocklist,
    setBlocklist(list: unknown): string[] {
      if (!Array.isArray(list)) throw new Error('The list of sites is invalid.');
      const clean = sanitizeBlocklist(list);
      kv.set(BLOCKLIST_KEY, clean);
      return clean;
    },
    start(minutes: unknown, list: unknown): FocusSession {
      if (running()) throw new Error('A focus session is already running.');
      const session = startSession(clock.now(), minutes, list);
      kv.set(BLOCKLIST_KEY, session.blocklist);
      kv.set(SESSION_KEY, session);
      current = session;
      return session;
    },
    extend(minutes = EXTEND_MINUTES): FocusSession {
      const session = running();
      if (!session) throw new Error('No focus session is running.');
      current = extendSession(session, minutes, clock.now());
      kv.set(SESSION_KEY, current);
      return current;
    },
    /** Ends the running session early. Returns what was recorded, or null if none was running. */
    end(): EndedSession | null {
      const session = running();
      return session ? record(session, clock.now(), false) : null;
    },
    /** Ends the session if its time is up; returns what was recorded. Safe to call any time. */
    expire(): EndedSession | null {
      return current && isOver(current, clock.now()) ? record(current, current.endsAt, true) : null;
    },
  };
}
export type FocusStore = ReturnType<typeof createFocusStore>;
