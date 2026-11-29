// JWT decoding (no signature verification: that needs the issuer's key).

import { base64Decode } from './encoding';

export interface DecodedJwt {
  header: Record<string, unknown>;
  payload: unknown;
  signature: string;
  /** Expiry / validity in ms since epoch, from the registered claims when present. */
  expiresAt: number | null;
  issuedAt: number | null;
  notBefore: number | null;
  expired: boolean | null;
}

function decodePart(part: string, name: string): unknown {
  let text: string;
  try {
    text = base64Decode(part);
  } catch {
    throw new Error(`The ${name} isn't valid Base64URL.`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`The ${name} isn't valid JSON.`);
  }
}

const claimTime = (payload: unknown, claim: string): number | null => {
  const v = payload && typeof payload === 'object' ? (payload as Record<string, unknown>)[claim] : undefined;
  return typeof v === 'number' && Number.isFinite(v) ? v * 1000 : null;
};

export function decodeJwt(token: string, now = Date.now()): DecodedJwt {
  const clean = token.trim().replace(/^Bearer\s+/i, '');
  if (!clean) throw new Error('Paste a JWT.');
  const parts = clean.split('.');
  if (parts.length !== 3) throw new Error(`A JWT has 3 parts separated by dots; this has ${parts.length}.${parts.length === 5 ? ' (5 parts is an encrypted JWE, which can’t be decoded without the key.)' : ''}`);
  const header = decodePart(parts[0], 'header');
  if (!header || typeof header !== 'object' || Array.isArray(header)) throw new Error('The header must be a JSON object.');
  const payload = decodePart(parts[1], 'payload');
  const expiresAt = claimTime(payload, 'exp');
  return {
    header: header as Record<string, unknown>,
    payload,
    signature: parts[2],
    expiresAt,
    issuedAt: claimTime(payload, 'iat'),
    notBefore: claimTime(payload, 'nbf'),
    expired: expiresAt === null ? null : expiresAt <= now,
  };
}
