// Reads the "Chrome Safe Storage" password from the macOS Keychain with Apple's `security` tool.
// macOS shows its own permission dialog for this ("security wants to use your confidential
// information stored in 'Chrome Safe Storage'"); the user may allow or deny it.

import { execFile } from 'node:child_process';

/** How long we wait for the user to answer the Keychain dialog. */
const TIMEOUT_MS = 3 * 60 * 1000;

export class KeychainError extends Error {}

export function readChromeSafeStoragePassword(): Promise<string> {
  if (process.platform !== 'darwin') return Promise.reject(new KeychainError('Importing Chrome passwords is only supported on macOS.'));
  return new Promise((resolve, reject) => {
    execFile(
      '/usr/bin/security',
      ['find-generic-password', '-w', '-s', 'Chrome Safe Storage'],
      { timeout: TIMEOUT_MS, maxBuffer: 64 * 1024 },
      (err, stdout, stderr) => {
        const password = String(stdout ?? '').replace(/\r?\n$/, '');
        if (!err && password) return resolve(password);
        const detail = `${stderr ?? ''} ${err?.message ?? ''}`;
        if (/could not be found/i.test(detail)) reject(new KeychainError("Chrome's password key wasn't found in your Keychain."));
        else if ((err as { killed?: boolean } | null)?.killed) reject(new KeychainError('The Keychain request timed out.'));
        else reject(new KeychainError('macOS did not allow Jape to read Chrome’s passwords (Keychain access was denied).'));
      },
    );
  });
}
