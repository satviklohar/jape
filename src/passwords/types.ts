// Shapes shared by the password manager's main process and its React screens (type-only for the UI).

/** A saved login as the UI sees it in lists: never includes the password. */
export interface LoginSummary {
  id: string;
  /** scheme + host + port, e.g. "https://example.com" */
  origin: string;
  username: string;
  createdAt: number;
  updatedAt: number;
  lastUsedAt: number | null;
  timesUsed: number;
}

export interface NeverEntry {
  origin: string;
  addedAt: number;
}

export interface VaultState {
  /** False when macOS secure storage (Keychain) can't be used: nothing can be saved then. */
  encryption: boolean;
  logins: LoginSummary[];
  never: NeverEntry[];
  warnings: string[];
}

/** Pushed to the UI as 'pw:offer' when a page submitted a new or changed login. */
export interface SaveOffer {
  id: string;
  kind: 'save' | 'update';
  origin: string;
  username: string;
  /** Milliseconds until main forgets the pending credentials. */
  expiresIn: number;
}

export interface ChromeProfile {
  /** Folder name inside Chrome's data directory: "Default", "Profile 1"… */
  dir: string;
  name: string;
  email: string | null;
  has: { bookmarks: boolean; history: boolean; passwords: boolean };
}

export interface ChromeProfiles {
  /** Chrome's data directory (shown to the user), or null when Chrome isn't installed. */
  dataDir: string | null;
  profiles: ChromeProfile[];
}

export interface ImportChoice {
  profile: string;
  bookmarks: boolean;
  history: boolean;
  passwords: boolean;
}

export type ImportStep = 'bookmarks' | 'history' | 'keychain' | 'passwords';

export interface ImportCounts {
  imported: number;
  skipped: number;
  /** Set when this part couldn't be imported at all. */
  error?: string;
}

export interface ImportResult {
  bookmarks?: ImportCounts;
  history?: ImportCounts;
  passwords?: ImportCounts & { updated: number; failed: number; neverSites: number };
}

// ---------- Password Checkup ----------

export type CheckupIssue = 'breached' | 'reused' | 'weak';
export type WeakReason = 'short' | 'common' | 'digits' | 'pattern' | 'site' | 'username';

export interface CheckupSummary {
  total: number;
  /** Logins whose password is weak / used on 2+ sites. */
  weak: number;
  reused: number;
  /** Logins found in known data breaches; null until a leak check has run. */
  breached: number | null;
  /** When the last leak check ran (null: never). */
  checkedAt: number | null;
  /** Logins added or changed since the last leak check (their leak status is unknown). */
  unchecked: number;
}

export interface CheckupLogin {
  id: string;
  origin: string;
  username: string;
  issues: CheckupIssue[];
  weakReason?: WeakReason;
  /** How many sites share this password (when reused). */
  reusedOn?: number;
  /** How many times the password appears in known breaches (when breached). */
  breachCount?: number;
}

export interface LeakCheckResult {
  checked: number;
  breached: number;
  /** Logins that couldn't be checked (some requests failed). */
  failed: number;
}

/** Pushed as 'pw:checkupProgress' while a leak check runs. */
export interface LeakCheckProgress {
  done: number;
  total: number;
}
