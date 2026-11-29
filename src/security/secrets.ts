import { safeStorage } from 'electron';

// Secret storage for the main process: the one place Jape talks to Electron's safeStorage (a key
// held in the macOS Keychain). It uses the asynchronous API: the synchronous one is deprecated and
// reports "unavailable" in the packaged app (built with the EnableCookieEncryption fuse).
// Ciphertext written by the old synchronous encryptString still decrypts here.
//
// Stores (vault, Developer, API keys) take a `Cipher` so tests can inject a fake; `secretsCipher`
// is the real one.

export interface Cipher {
  available(): Promise<boolean>;
  /** Returns base64 ciphertext. */
  encrypt(plain: string): Promise<string>;
  /** `reEncrypt`: the key was rotated or upgraded; encrypt `text` again and store it. */
  decrypt(base64: string): Promise<{ text: string; reEncrypt: boolean }>;
}

export class SecretsError extends Error {}
/** Secure storage (the Keychain) can't be used right now. */
export class SecretsUnavailableError extends SecretsError {
  constructor() {
    super("Secure storage (the macOS Keychain) isn't available to Jape right now.");
  }
}

let known = false; // true once secure storage has been reported available
let checking: Promise<boolean> | null = null;

/** Whether secrets can be encrypted. Remembered after the first "yes"; a "no" is asked again next time. */
export function secretsAvailable(): Promise<boolean> {
  if (known) return Promise.resolve(true);
  if (!checking) {
    const check = (async () => {
      try {
        known = (await safeStorage.isAsyncEncryptionAvailable()) === true;
      } catch {
        known = false;
      }
      return known;
    })();
    checking = check;
    void check.finally(() => {
      if (checking === check) checking = null;
    });
  }
  return checking;
}

/** Encrypts text; resolves with base64 ciphertext. Rejects (never falls back to plain text) when it can't. */
export async function encryptSecret(text: string): Promise<string> {
  if (typeof text !== 'string') throw new SecretsError('Only text can be encrypted.');
  if (!(await secretsAvailable())) throw new SecretsUnavailableError();
  let sealed: Buffer;
  try {
    sealed = await safeStorage.encryptStringAsync(text);
  } catch (err) {
    throw new SecretsError(`Encryption failed: ${(err as Error)?.message ?? String(err)}`);
  }
  return Buffer.from(sealed).toString('base64');
}

/** Decrypts base64 ciphertext from encryptSecret (or from the old synchronous encryptString). */
export async function decryptSecret(base64: string): Promise<{ text: string; reEncrypt: boolean }> {
  if (typeof base64 !== 'string' || base64 === '') throw new SecretsError('There is nothing to decrypt.');
  if (!(await secretsAvailable())) throw new SecretsUnavailableError();
  let opened: { result: string; shouldReEncrypt: boolean };
  try {
    opened = await safeStorage.decryptStringAsync(Buffer.from(base64, 'base64'));
  } catch (err) {
    throw new SecretsError(`Decryption failed: ${(err as Error)?.message ?? String(err)}`);
  }
  if (typeof opened?.result !== 'string') throw new SecretsError('Decryption failed: no text came back.');
  return { text: opened.result, reEncrypt: opened.shouldReEncrypt === true };
}

export const secretsCipher: Cipher = { available: secretsAvailable, encrypt: encryptSecret, decrypt: decryptSecret };

/** Tests only: forget the remembered availability. */
export function resetSecretsForTests(): void {
  known = false;
  checking = null;
}
