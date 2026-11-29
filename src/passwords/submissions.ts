// Decides when credentials a page submitted count as a successful login worth offering to save.
//
// A page reports a submission (form submit, login button click, Enter) as soon as it happens. We
// then wait for a sign that the login went through:
//  - the page navigated, and the login form did NOT come back on the same origin within a short
//    grace period (a returning form usually means "wrong password"); or
//  - the password field disappeared without a navigation (single-page apps).
// Nothing happens if neither occurs within a minute. Keys are webContents ids. Pure (timers are
// injectable), so it can be unit-tested.

export interface Submission {
  origin: string;
  username: string;
  password: string;
}

interface Entry {
  submission: Submission;
  at: number;
  timer: ReturnType<typeof setTimeout> | null;
}

export const GRACE_MS = 3000;
export const MAX_AGE_MS = 60 * 1000;

export function createSubmissionTracker(opts: {
  onLogin: (key: number, submission: Submission) => void;
  graceMs?: number;
  maxAgeMs?: number;
  now?: () => number;
}) {
  const grace = opts.graceMs ?? GRACE_MS;
  const maxAge = opts.maxAgeMs ?? MAX_AGE_MS;
  const now = opts.now ?? Date.now;
  const pending = new Map<number, Entry>();

  function forget(key: number): void {
    const entry = pending.get(key);
    if (entry?.timer) clearTimeout(entry.timer);
    pending.delete(key);
  }
  /** Returns the entry if it's still fresh; drops stale ones. */
  function fresh(key: number): Entry | null {
    const entry = pending.get(key);
    if (!entry) return null;
    if (now() - entry.at > maxAge) {
      forget(key);
      return null;
    }
    return entry;
  }
  function succeed(key: number): void {
    const entry = fresh(key);
    if (!entry) return;
    forget(key);
    opts.onLogin(key, entry.submission);
  }

  return {
    /** A page submitted credentials. A newer submission replaces an older one. */
    submitted(key: number, submission: Submission): void {
      forget(key);
      pending.set(key, { submission, at: now(), timer: null });
    },
    /** The page's main frame navigated: succeed unless the login form shows up again. */
    navigated(key: number): void {
      const entry = fresh(key);
      if (!entry || entry.timer) return;
      entry.timer = setTimeout(() => succeed(key), grace);
    },
    /** A page showed a login form. Right after a navigation on the same origin, that means failure. */
    formSeen(key: number, origin: string): void {
      const entry = pending.get(key);
      if (entry?.timer && entry.submission.origin === origin) forget(key);
    },
    /** The password field went away without a navigation (single-page app logged in). */
    formGone(key: number): void {
      const entry = fresh(key);
      if (entry && !entry.timer) succeed(key);
    },
    forget,
    size: () => pending.size,
  };
}
export type SubmissionTracker = ReturnType<typeof createSubmissionTracker>;
