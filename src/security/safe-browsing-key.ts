import { createSerialQueue } from '../core/serial';
import type { KeyValueStore } from '../database/kv';
import { decryptSecret, encryptSecret, secretsAvailable } from './secrets';

// The Google Safe Browsing API key. GOOGLE_SAFE_BROWSING_KEY in the environment wins; otherwise a
// key the user saved in the Security Center, encrypted with the macOS Keychain (safeStorage, see
// secrets.ts). Without encryption Jape refuses to store it rather than keep a secret in plain text.
// (Same approach as ai/ai-key.ts.)

export const SB_KEY_KV = 'sec.sbApiKey';
export const SB_KEY_ENV = 'GOOGLE_SAFE_BROWSING_KEY';

export type SbKeySource = 'env' | 'saved' | null;

/** Google API keys are 39 characters: "AIza" and 35 more of [A-Za-z0-9_-]. */
export const looksLikeGoogleApiKey = (key: string): boolean => /^AIza[0-9A-Za-z_-]{35}$/.test(key);

export function createSbKeyStore(kv: KeyValueStore) {
  const env = () => (process.env[SB_KEY_ENV] ?? '').trim();
  const serial = createSerialQueue(); // saves, clears and re-encryption happen in order
  return {
    source(): SbKeySource {
      if (env()) return 'env';
      return kv.get<string | null>(SB_KEY_KV, null) ? 'saved' : null;
    },
    /** The key from the environment, if set (known without asking the Keychain). */
    fromEnv(): string | null {
      return env() || null;
    },
    async get(): Promise<string | null> {
      if (env()) return env();
      const stored = kv.get<string | null>(SB_KEY_KV, null);
      if (!stored || !(await secretsAvailable())) return null;
      try {
        const { text, reEncrypt } = await decryptSecret(stored);
        if (reEncrypt)
          void serial(async () => {
            const fresh = await encryptSecret(text);
            if (kv.get<string | null>(SB_KEY_KV, null) === stored) kv.set(SB_KEY_KV, fresh); // unless saved again meanwhile
          }).catch(() => {});
        return text;
      } catch {
        return null; // Keychain entry changed (e.g. app re-signed): ask for the key again
      }
    },
    save(key: unknown): Promise<{ error?: string }> {
      const value = String(key ?? '').trim();
      return serial(async () => {
        if (!looksLikeGoogleApiKey(value)) return { error: 'That doesn\'t look like a Google API key (they start with "AIza" and are 39 characters long).' };
        if (!(await secretsAvailable()))
          return { error: `Secure storage isn't available, so Jape won't save the key. Set ${SB_KEY_ENV} in the environment instead.` };
        kv.set(SB_KEY_KV, await encryptSecret(value));
        return {};
      });
    },
    clear(): Promise<void> {
      return serial(() => kv.delete(SB_KEY_KV));
    },
  };
}
export type SbKeyStore = ReturnType<typeof createSbKeyStore>;
