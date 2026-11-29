// Text encodings for the Utilities tab: Base64 (UTF-8 safe), URL encoding, hashes and UUIDs.

export function base64Encode(text: string, urlSafe = false): string {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  const b64 = btoa(binary);
  return urlSafe ? b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : b64;
}

/** Decodes standard or URL-safe Base64 (padding optional, whitespace ignored) as UTF-8 text. */
export function base64Decode(input: string): string {
  const clean = input.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean)) throw new Error('Not valid Base64: only A–Z, a–z, 0–9, +, /, - and _ are allowed (plus = padding at the end).');
  const unpadded = clean.replace(/=+$/, '');
  if (unpadded.length % 4 === 1) throw new Error('Not valid Base64: the length is wrong (a character is missing or extra).');
  const padded = unpadded + '='.repeat((4 - (unpadded.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error(`Decoded ${bytes.length} bytes, but they aren't valid UTF-8 text (probably binary data).`);
  }
}

export type UrlMode = 'component' | 'uri';

/** "component" encodes everything reserved (for one query value); "uri" keeps :/?&=# intact. */
export const urlEncode = (text: string, mode: UrlMode): string => (mode === 'component' ? encodeURIComponent(text) : encodeURI(text));

export function urlDecode(text: string, mode: UrlMode, plusAsSpace = false): string {
  const input = plusAsSpace ? text.replace(/\+/g, ' ') : text;
  try {
    return mode === 'component' ? decodeURIComponent(input) : decodeURI(input);
  } catch {
    const bad = /%(?![0-9A-Fa-f]{2})|%[0-9A-Fa-f]{2}/.exec(input);
    throw new Error(`Malformed percent-encoding${bad ? ` near position ${bad.index + 1}` : ''}: "%" must be followed by two hex digits forming valid UTF-8.`);
  }
}

export const bytesToHex = (bytes: ArrayBuffer | Uint8Array): string =>
  Array.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');

export type HashAlgorithm = 'SHA-256' | 'SHA-1';

export async function hashText(text: string, algorithm: HashAlgorithm): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('Web Crypto is not available here.');
  return bytesToHex(await crypto.subtle.digest(algorithm, new TextEncoder().encode(text)));
}

/** RFC 4122 version 4 UUID from 16 random bytes. */
export function uuidv4(random: Uint8Array = crypto.getRandomValues(new Uint8Array(16))): string {
  const b = Uint8Array.from(random.subarray(0, 16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = bytesToHex(b);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
