import type { Db } from '../database/db';
import { clip, localDay } from '../core/url';

/** Site Time: seconds spent on each site per day, kept for a week, only on this computer. */
export const SITE_TIME_DAYS = 7;
const MAX_TICK_SECONDS = 30;

export function createSiteTimeStore(db: Db) {
  const forDay = db.prepare('SELECT host, seconds FROM site_time WHERE day = ?');
  const add = db.prepare('INSERT INTO site_time (day, host, seconds) VALUES (?, ?, ?) ON CONFLICT (day, host) DO UPDATE SET seconds = seconds + excluded.seconds');
  const prune = db.prepare('DELETE FROM site_time WHERE day NOT IN (SELECT DISTINCT day FROM site_time ORDER BY day DESC LIMIT ?)');

  const day = (d: string): Record<string, number> =>
    Object.fromEntries((forDay.all(d) as { host: string; seconds: number }[]).map((r) => [r.host, r.seconds]));

  return {
    today: (now = new Date()) => day(localDay(now)),
    /** Adds up to 30 seconds for `host` today and returns today's totals. */
    tick(host: unknown, seconds: unknown, now = new Date()): Record<string, number> {
      const key = clip(host, 253);
      const secs = Math.min(Number(seconds) || 0, MAX_TICK_SECONDS);
      if (key && secs > 0) {
        add.run(localDay(now), key, secs);
        prune.run(SITE_TIME_DAYS);
      }
      return day(localDay(now));
    },
    clear(): void {
      db.exec('DELETE FROM site_time');
    },
  };
}
export type SiteTimeStore = ReturnType<typeof createSiteTimeStore>;
