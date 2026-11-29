import { beforeEach, describe, expect, it, vi } from 'vitest';

// A fake of Electron's asynchronous safeStorage: reversible, visibly not plain text.
const ss = vi.hoisted(() => ({
  available: true as boolean | 'throw',
  availabilityChecks: 0,
  rotate: false,
  failEncrypt: false,
  failDecrypt: false,
}));
vi.mock('electron', () => ({
  safeStorage: {
    isAsyncEncryptionAvailable: async () => {
      ss.availabilityChecks++;
      if (ss.available === 'throw') throw new Error('no keychain');
      return ss.available;
    },
    encryptStringAsync: async (s: string) => {
      if (ss.failEncrypt) throw new Error('keychain said no');
      return Buffer.from(`v11:${[...s].reverse().join('')}`);
    },
    decryptStringAsync: async (b: Buffer) => {
      const raw = b.toString();
      if (ss.failDecrypt || !raw.startsWith('v1')) throw new Error('bad ciphertext');
      return { result: [...raw.slice(4)].reverse().join(''), shouldReEncrypt: ss.rotate };
    },
  },
}));

import { decryptSecret, encryptSecret, resetSecretsForTests, secretsAvailable, secretsCipher, SecretsError, SecretsUnavailableError } from '../src/security/secrets';

beforeEach(() => {
  resetSecretsForTests();
  Object.assign(ss, { available: true, availabilityChecks: 0, rotate: false, failEncrypt: false, failDecrypt: false });
});

describe('secret storage', () => {
  it('remembers availability after the first yes, and asks again after a no', async () => {
    ss.available = false;
    expect(await secretsAvailable()).toBe(false);
    expect(await secretsAvailable()).toBe(false);
    expect(ss.availabilityChecks).toBe(2);
    ss.available = true;
    expect(await secretsAvailable()).toBe(true);
    ss.available = false; // once available, it stays so (the Keychain doesn't go away mid-session)
    expect(await secretsAvailable()).toBe(true);
    expect(ss.availabilityChecks).toBe(3);
  });

  it('shares one check between concurrent callers and treats a failing check as unavailable', async () => {
    const all = await Promise.all([secretsAvailable(), secretsAvailable(), secretsAvailable()]);
    expect(all).toEqual([true, true, true]);
    expect(ss.availabilityChecks).toBe(1);

    resetSecretsForTests();
    ss.available = 'throw';
    expect(await secretsAvailable()).toBe(false);
    ss.available = true;
    expect(await secretsAvailable()).toBe(true);
  });

  it('round-trips text through base64 ciphertext', async () => {
    const sealed = await encryptSecret('sk-ant-secret ✓');
    expect(sealed).not.toContain('secret');
    expect(Buffer.from(sealed, 'base64').toString()).toMatch(/^v11:/);
    expect(await decryptSecret(sealed)).toEqual({ text: 'sk-ant-secret ✓', reEncrypt: false });
    expect(await secretsCipher.decrypt(await secretsCipher.encrypt(''))).toEqual({ text: '', reEncrypt: false });
  });

  it('decrypts data written by the old synchronous API (same ciphertext format)', async () => {
    const legacy = Buffer.from('v10:' + [...'old secret'].reverse().join('')).toString('base64');
    expect((await decryptSecret(legacy)).text).toBe('old secret');
  });

  it('passes on the re-encrypt flag', async () => {
    const sealed = await encryptSecret('x');
    ss.rotate = true;
    expect(await decryptSecret(sealed)).toEqual({ text: 'x', reEncrypt: true });
  });

  it('rejects with clear errors and never returns plain text', async () => {
    ss.available = false;
    await expect(encryptSecret('x')).rejects.toBeInstanceOf(SecretsUnavailableError);
    await expect(encryptSecret('x')).rejects.toThrow(/Keychain\) isn't available/);
    await expect(decryptSecret('AAAA')).rejects.toBeInstanceOf(SecretsUnavailableError);

    ss.available = true;
    ss.failEncrypt = true;
    await expect(encryptSecret('x')).rejects.toThrow(/Encryption failed: keychain said no/);
    ss.failEncrypt = false;
    await expect(decryptSecret(Buffer.from('garbage').toString('base64'))).rejects.toThrow(/Decryption failed/);
    await expect(decryptSecret('')).rejects.toBeInstanceOf(SecretsError);
  });
});
