// Decrypts passwords from Chrome's "Login Data" on macOS.
//
// Chrome encrypts each password with AES-128-CBC. The key is PBKDF2-SHA1 of the "Chrome Safe
// Storage" password from the macOS Keychain (salt "saltysalt", 1003 iterations, 16 bytes), the IV
// is 16 spaces, and the ciphertext starts with "v10". Newer Chrome versions may put a 32-byte
// SHA-256 hash of the site's domain in front of the plaintext; it's removed here.

import crypto from 'node:crypto';

export const CHROME_SALT = 'saltysalt';
export const CHROME_ITERATIONS = 1003;
export const CHROME_IV = Buffer.alloc(16, 0x20);
const PREFIXES = ['v10', 'v11'];

export const chromeKey = (keychainPassword: string): Buffer =>
  crypto.pbkdf2Sync(keychainPassword, CHROME_SALT, CHROME_ITERATIONS, 16, 'sha1');

const utf8 = new TextDecoder('utf-8', { fatal: true });
function asText(bytes: Uint8Array): string | null {
  try {
    const text = utf8.decode(bytes);
    // Typed passwords never contain control characters; their presence means "not plain text".
    return /[\u0000-\u0008\u000b-\u001f\u007f]/.test(text) ? null : text;
  } catch {
    return null;
  }
}

/**
 * Removes a leading SHA-256 domain hash: either the hash of one of `domains` (exact match), or —
 * when the first 32 bytes aren't text but the rest is — whatever hash Chrome used.
 */
export function stripDomainHash(plain: Buffer, domains: string[] = []): Buffer {
  if (plain.length < 32) return plain;
  const head = plain.subarray(0, 32);
  for (const domain of domains) {
    if (domain && crypto.createHash('sha256').update(domain).digest().equals(head)) return plain.subarray(32);
  }
  if (asText(plain) === null && asText(head) === null && plain.length > 32 && asText(plain.subarray(32)) !== null) return plain.subarray(32);
  return plain;
}

/** Decrypts one password_value. Returns null if it isn't in a format we know or doesn't decrypt. */
export function decryptChromePassword(value: Uint8Array, key: Buffer, domains: string[] = []): string | null {
  const buf = Buffer.from(value);
  const prefix = buf.subarray(0, 3).toString('latin1');
  if (!PREFIXES.includes(prefix)) return null;
  const body = buf.subarray(3);
  if (body.length === 0 || body.length % 16 !== 0) return null;
  let plain: Buffer;
  try {
    const decipher = crypto.createDecipheriv('aes-128-cbc', key, CHROME_IV);
    plain = Buffer.concat([decipher.update(body), decipher.final()]);
  } catch {
    return null; // wrong key or corrupt data (bad padding)
  }
  return asText(stripDomainHash(plain, domains));
}

/** The domains Chrome may have hashed for a login row. */
export function domainCandidates(originUrl: string, signonRealm: string): string[] {
  const out = new Set<string>();
  for (const s of [signonRealm, originUrl]) {
    if (!s) continue;
    out.add(s);
    try {
      const u = new URL(s);
      out.add(u.hostname);
      out.add(u.host);
      out.add(u.origin);
      out.add(`${u.origin}/`);
    } catch {
      // not a URL
    }
  }
  return [...out];
}
