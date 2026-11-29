// Pending "Save password?" offers. The credentials a page submitted wait here, in main-process
// memory only, until the user answers the prompt — or for a couple of minutes, after which they're
// forgotten. The UI only ever gets the offer id, origin and username.

import crypto from 'node:crypto';

export interface PendingCredentials {
  kind: 'save' | 'update';
  origin: string;
  username: string;
  password: string;
}

export const OFFER_TTL_MS = 2 * 60 * 1000;
const MAX_OFFERS = 20;

export function createOfferBook(opts: { ttlMs?: number; now?: () => number } = {}) {
  const ttl = opts.ttlMs ?? OFFER_TTL_MS;
  const now = opts.now ?? Date.now;
  const offers = new Map<string, PendingCredentials & { expiresAt: number }>();

  function purge(): void {
    const t = now();
    for (const [id, offer] of offers) if (offer.expiresAt <= t) offers.delete(id);
  }

  return {
    /** Stores credentials and returns the new offer's id. Replaces an older offer for the same login. */
    add(credentials: PendingCredentials): { id: string; expiresIn: number } {
      purge();
      for (const [id, o] of offers) if (o.origin === credentials.origin && o.username === credentials.username) offers.delete(id);
      while (offers.size >= MAX_OFFERS) offers.delete(offers.keys().next().value as string);
      const id = crypto.randomBytes(16).toString('base64url');
      offers.set(id, { ...credentials, expiresAt: now() + ttl });
      return { id, expiresIn: ttl };
    },
    /** Removes and returns an offer, or null if it's unknown or expired. */
    take(id: unknown): PendingCredentials | null {
      purge();
      if (typeof id !== 'string') return null;
      const offer = offers.get(id);
      if (!offer) return null;
      offers.delete(id);
      const { expiresAt: _expiresAt, ...credentials } = offer;
      return credentials;
    },
    size(): number {
      purge();
      return offers.size;
    },
    clear: () => offers.clear(),
  };
}
export type OfferBook = ReturnType<typeof createOfferBook>;
