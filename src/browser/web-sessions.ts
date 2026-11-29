import { session, type Session } from 'electron';
import { DEFAULT_PARTITION, isAllowedPartition, isPrivatePartition } from './partitions';

export type SessionHook = (ses: Session, info: { partition: string; isPrivate: boolean }) => void;

/**
 * Every Chromium session that web pages run in (default identity, other identities, private
 * windows). Features that must apply to all of them — user agent, downloads, ad blocking, password
 * autofill — register a hook once with onSession(); it runs for sessions that already exist and
 * for every new one, before any page loads in it.
 */
export function createWebSessions() {
  const sessions = new Map<string, Session>();
  const hooks: SessionHook[] = [];

  function get(partition: string): Session {
    const name = isAllowedPartition(partition) ? partition : DEFAULT_PARTITION;
    let ses = sessions.get(name);
    if (!ses) {
      ses = session.fromPartition(name);
      sessions.set(name, ses);
      const info = { partition: name, isPrivate: isPrivatePartition(name) };
      for (const hook of hooks) hook(ses, info);
    }
    return ses;
  }

  return {
    get,
    default: () => get(DEFAULT_PARTITION),
    onSession(hook: SessionHook): void {
      hooks.push(hook);
      for (const [partition, ses] of sessions) hook(ses, { partition, isPrivate: isPrivatePartition(partition) });
    },
    /** True for any session Jape created for web pages (never Jape's own UI session). */
    isWebSession: (ses: Session) => [...sessions.values()].includes(ses),
    all: () => [...sessions.values()],
    /** Forget a private session once its window closes (Chromium frees it with the last page). */
    drop(partition: string): void {
      if (isPrivatePartition(partition)) sessions.delete(partition);
    },
  };
}
export type WebSessions = ReturnType<typeof createWebSessions>;
