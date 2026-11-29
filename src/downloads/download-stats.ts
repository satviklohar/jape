// The numbers behind the downloads list, the Dock badge and the Dock progress bar. Pure (no
// Electron), so they can be unit-tested.

/**
 * A download's speed, smoothed so the "time left" doesn't jump around: an exponentially weighted
 * average of the instantaneous rate, weighted by how much time each sample covers (a sample taken
 * after 2 s counts more than one after 100 ms). `halfLifeMs` is how quickly old samples fade.
 */
export function createSpeedMeter(halfLifeMs = 2000) {
  let lastBytes = -1;
  let lastAt = 0;
  let speed = 0;
  let primed = false;

  return {
    /** Records `bytes` received in total at time `now` (ms); returns the smoothed bytes/second. */
    sample(bytes: number, now: number): number {
      if (lastBytes < 0 || bytes < lastBytes) {
        lastBytes = bytes;
        lastAt = now;
        return speed;
      }
      const dt = now - lastAt;
      if (dt < 100) return speed; // too short to measure; wait for the next one
      const rate = ((bytes - lastBytes) * 1000) / dt;
      if (!primed) {
        speed = rate;
        primed = true;
      } else {
        const weight = 1 - Math.pow(0.5, dt / halfLifeMs);
        speed += (rate - speed) * weight;
      }
      lastBytes = bytes;
      lastAt = now;
      return speed;
    },
    /** Forgets everything (after a pause, so the paused time doesn't drag the speed down). */
    reset(): void {
      lastBytes = -1;
      lastAt = 0;
      speed = 0;
      primed = false;
    },
    get speed(): number {
      return speed;
    },
  };
}
export type SpeedMeter = ReturnType<typeof createSpeedMeter>;

/** Seconds left at `speed` bytes/s, or null when it can't be known (no size, or no speed yet). */
export function timeLeft(received: number, total: number, speed: number): number | null {
  if (!(total > 0) || !(speed > 0)) return null;
  const remaining = Math.max(0, total - received);
  return Math.ceil(remaining / speed);
}

export interface Aggregate {
  /** Downloads still going (including paused ones and ones waiting for a decision). */
  active: number;
  /** For BrowserWindow.setProgressBar: -1 none, 0…1 the overall fraction, 2 indeterminate. */
  progress: number;
}

/** What the Dock shows: how many downloads are going, and how far along they are together. */
export function aggregate(entries: Iterable<{ state: string; received: number; total: number }>): Aggregate {
  let active = 0;
  let received = 0;
  let total = 0;
  let unknown = false;
  for (const e of entries) {
    if (e.state !== 'progressing') continue;
    active++;
    if (e.total > 0) {
      received += Math.min(e.received, e.total);
      total += e.total;
    } else unknown = true;
  }
  if (!active) return { active: 0, progress: -1 };
  if (unknown && !total) return { active, progress: 2 };
  return { active, progress: total ? Math.min(1, received / total) : 2 };
}

/**
 * Why a download stopped, in words. Chromium doesn't tell Electron the reason, so Jape checks the
 * likely causes itself: no connection, the folder can't be written to, the disk is full.
 */
export function failureReason(f: { online: boolean; writable: boolean; freeBytes: number | null; received: number; total: number }): string {
  if (!f.writable) return 'Can’t save to the Downloads folder';
  if (f.freeBytes != null && (f.freeBytes < 1_000_000 || (f.total > 0 && f.freeBytes < f.total - f.received))) return 'Disk full';
  if (!f.online) return 'No internet connection';
  if (f.received === 0) return 'Couldn’t reach the server';
  return 'Network error';
}
