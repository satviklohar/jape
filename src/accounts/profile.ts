import type { KeyValueStore } from '../database/kv';
import { EMAIL_RE, clip } from '../core/url';

export interface Profile {
  email: string;
  name: string;
  picture: string | null; // https URL of the account photo
  provider: 'google' | 'email';
}

/** Validates a profile from any source; returns null if it has no valid email. */
export function cleanProfile(p: unknown): Profile | null {
  const raw = (p ?? {}) as Record<string, unknown>;
  const email = String(raw.email ?? '').trim().toLowerCase();
  if (!EMAIL_RE.test(email)) return null;
  const picture = String(raw.picture ?? '');
  return {
    email,
    name: clip(raw.name, 100),
    picture: /^https:\/\//i.test(picture) ? picture : null,
    provider: raw.provider === 'google' ? 'google' : 'email',
  };
}

export interface ProfileStore {
  get(): Profile | null;
  set(profile: Profile): void;
  clear(): void;
}

export function createProfileStore(kv: KeyValueStore): ProfileStore {
  let profile = cleanProfile(kv.get('profile', null));
  return {
    get: () => profile,
    set(next) {
      profile = next;
      kv.set('profile', next);
    },
    clear() {
      profile = null;
      kv.delete('profile');
    },
  };
}
