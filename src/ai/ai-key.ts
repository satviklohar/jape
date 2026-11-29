import { createSerialQueue } from '../core/serial';
import type { KeyValueStore } from '../database/kv';
import { decryptSecret, encryptSecret, secretsAvailable } from '../security/secrets';

// The Anthropic API key. ANTHROPIC_API_KEY in the environment wins; otherwise a key the user saved
// in Settings, encrypted with the macOS Keychain (safeStorage, see security/secrets.ts). Without
// encryption we refuse to store it rather than keep a secret in plain text.

const KV_KEY = 'ai.apiKey';

export type KeySource = 'env' | 'saved' | null;

export const looksLikeApiKey = (key: string) => /^sk-ant-[A-Za-z0-9_-]{20,}$/.test(key);

export function createAiKeyStore(kv: KeyValueStore) {
  const serial = createSerialQueue(); // saves, clears and re-encryption happen in order
  return {
    source(): KeySource {
      if (process.env.ANTHROPIC_API_KEY) return 'env';
      return kv.get<string | null>(KV_KEY, null) ? 'saved' : null;
    },
    async get(): Promise<string | null> {
      if (process.env.ANTHROPIC_API_KEY) return process.env.ANTHROPIC_API_KEY;
      const stored = kv.get<string | null>(KV_KEY, null);
      if (!stored || !(await secretsAvailable())) return null;
      try {
        const { text, reEncrypt } = await decryptSecret(stored);
        if (reEncrypt)
          void serial(async () => {
            const fresh = await encryptSecret(text);
            if (kv.get<string | null>(KV_KEY, null) === stored) kv.set(KV_KEY, fresh); // unless saved again meanwhile
          }).catch(() => {});
        return text;
      } catch {
        return null; // Keychain entry changed (e.g. app re-signed): ask for the key again
      }
    },
    save(key: unknown): Promise<{ error?: string }> {
      const value = String(key ?? '').trim();
      return serial(async () => {
        if (!looksLikeApiKey(value)) return { error: 'That doesn\'t look like an Anthropic API key (they start with "sk-ant-").' };
        if (!(await secretsAvailable())) return { error: 'Secure storage isn\'t available, so Jape won\'t save the key. Set ANTHROPIC_API_KEY instead.' };
        kv.set(KV_KEY, await encryptSecret(value));
        return {};
      });
    },
    clear(): Promise<void> {
      return serial(() => kv.delete(KV_KEY));
    },
    encryptionAvailable: (): Promise<boolean> => secretsAvailable(),
  };
}
