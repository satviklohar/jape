import { describe, expect, it } from 'vitest';
// @ts-expect-error — plain .mjs script without type declarations
import { classify, parseSums } from '../scripts/site-manifest.mjs';

describe('site manifest', () => {
  it('recognises each installer by its file name', () => {
    expect(classify('Jape-1.0.0-arm64.dmg')).toEqual({ platform: 'mac', arch: 'arm64', kind: 'dmg' });
    expect(classify('Jape-1.0.0-x64.dmg')).toEqual({ platform: 'mac', arch: 'x64', kind: 'dmg' });
    expect(classify('Jape-1.0.0-x64-setup.exe')).toEqual({ platform: 'windows', arch: 'x64', kind: 'exe' });
    expect(classify('Jape-1.0.0-x64.AppImage')).toEqual({ platform: 'linux', arch: 'x64', kind: 'appimage' });
    expect(classify('Jape-Android-1.1.0.apk')).toEqual({ platform: 'android', arch: 'universal', kind: 'apk' });
    for (const other of ['SHA256SUMS.txt', 'Jape-1.0.0-arm64.dmg.blockmap', 'latest-mac.yml', 'Jape-1.0.0-x64.zip']) expect(classify(other)).toBeNull();
  });

  it('reads sha256sum output', () => {
    const a = 'a'.repeat(64);
    const b = 'B'.repeat(64);
    const sums = parseSums(`${a}  Jape-1.0.0-x64.dmg\n${b} *Jape-1.0.0-x64-setup.exe\nnot a line\n`);
    expect(sums.get('Jape-1.0.0-x64.dmg')).toBe(a);
    expect(sums.get('Jape-1.0.0-x64-setup.exe')).toBe('b'.repeat(64));
    expect(sums.size).toBe(2);
  });
});
