import { describe, expect, it } from 'vitest';
import { computeFullPageClip, decodePngDataUrl, isPngDataUrl, isValidWcId, MAX_PNG_BYTES, PNG_PREFIX, pngSize, sanitizeFileName } from '../src/tools/validate';

// A real 1×1 PNG.
const PNG_1x1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('PNG data URL validation', () => {
  it('accepts a PNG data URL and reads its size', () => {
    const bytes = decodePngDataUrl(PNG_PREFIX + PNG_1x1);
    expect(pngSize(bytes)).toEqual({ width: 1, height: 1 });
    expect(isPngDataUrl(PNG_PREFIX + PNG_1x1)).toBe(true);
  });

  it('rejects other types, other encodings and non-strings', () => {
    expect(isPngDataUrl(`data:image/jpeg;base64,${PNG_1x1}`)).toBe(false);
    expect(isPngDataUrl(`data:image/svg+xml;base64,${PNG_1x1}`)).toBe(false);
    expect(isPngDataUrl(`data:image/png,${PNG_1x1}`)).toBe(false);
    expect(isPngDataUrl(`DATA:image/png;base64,${PNG_1x1}`)).toBe(false);
    expect(isPngDataUrl(`https://x/${PNG_1x1}`)).toBe(false);
    expect(isPngDataUrl(42)).toBe(false);
    expect(isPngDataUrl(null)).toBe(false);
    expect(isPngDataUrl(PNG_PREFIX)).toBe(false);
  });

  it('rejects broken base64 and bytes that are not a PNG', () => {
    expect(isPngDataUrl(`${PNG_PREFIX}${PNG_1x1.slice(0, -1)}`)).toBe(false);
    expect(isPngDataUrl(`${PNG_PREFIX}${PNG_1x1.replace('i', '*')}`)).toBe(false);
    expect(isPngDataUrl(PNG_PREFIX + Buffer.from('GIF89a not a png at all!!').toString('base64'))).toBe(false);
  });

  it('rejects anything over 40 MB before decoding', () => {
    const huge = PNG_PREFIX + 'A'.repeat(Math.ceil(MAX_PNG_BYTES / 3) * 4 + 4);
    expect(() => decodePngDataUrl(huge)).toThrow(/too large/);
  });
});

describe('file names', () => {
  it('keeps normal names and adds .png', () => {
    expect(sanitizeFileName('Screenshot example.com 2026-11-28 at 09.05.03.png')).toBe('Screenshot example.com 2026-11-28 at 09.05.03.png');
    expect(sanitizeFileName('My shot')).toBe('My shot.png');
  });

  it('strips path separators, traversal, control and reserved characters', () => {
    expect(sanitizeFileName('../../etc/passwd')).toBe('etc-passwd.png');
    expect(sanitizeFileName('a\\b/c:d*e?f"g<h>i|j')).toBe('a-b-c-d-e-f-g-h-i-j.png');
    expect(sanitizeFileName('bad\u0000\u0007name\n.png')).toBe('badname.png');
    expect(sanitizeFileName('evil‮gnp.exe')).toBe('evilgnp.exe.png');
    expect(sanitizeFileName('.hidden')).toBe('hidden.png');
    expect(sanitizeFileName('CON')).toBe('_CON.png');
  });

  it('falls back for empty or non-string names and caps the length', () => {
    expect(sanitizeFileName('')).toBe('Screenshot.png');
    expect(sanitizeFileName('...')).toBe('Screenshot.png');
    expect(sanitizeFileName(undefined)).toBe('Screenshot.png');
    expect(sanitizeFileName({})).toBe('Screenshot.png');
    expect(sanitizeFileName('x'.repeat(500)).length).toBe(124);
  });
});

describe('full-page clip', () => {
  it('captures the whole content at the page’s pixel ratio', () => {
    const c = computeFullPageClip({ cssContentSize: { width: 1280, height: 5000 }, contentSize: { width: 2560, height: 10000 } });
    expect(c.clip).toEqual({ x: 0, y: 0, width: 1280, height: 5000, scale: 1 });
    expect(c).toMatchObject({ cut: false, pixelWidth: 2560, pixelHeight: 10000, pixelRatio: 2 });
  });

  it('caps very tall pages at 16000 image pixels and says so', () => {
    const c = computeFullPageClip({ cssContentSize: { width: 1280, height: 40000 }, contentSize: { width: 2560, height: 80000 } });
    expect(c.clip.height).toBe(8000);
    expect(c.pixelHeight).toBe(16000);
    expect(c.cut).toBe(true);
    const oneX = computeFullPageClip({ cssContentSize: { width: 1000, height: 20000 }, contentSize: { width: 1000, height: 20000 } });
    expect(oneX.clip.height).toBe(16000);
    expect(oneX.cut).toBe(true);
  });

  it('caps very wide pages too, rounds up fractions, and never returns an empty clip', () => {
    const wide = computeFullPageClip({ cssContentSize: { width: 12000, height: 800.4 } });
    expect(wide.clip).toMatchObject({ width: 8000, height: 801 });
    expect(wide.cut).toBe(true);
    const empty = computeFullPageClip({});
    expect(empty.clip).toMatchObject({ width: 1, height: 1 });
    // Short pages capture at least the viewport.
    const short = computeFullPageClip({ cssContentSize: { width: 1200, height: 300 }, cssLayoutViewport: { clientWidth: 1200, clientHeight: 700 } });
    expect(short.clip.height).toBe(700);
  });

  it('validates webContents ids', () => {
    expect(isValidWcId(3)).toBe(true);
    expect(isValidWcId(0)).toBe(false);
    expect(isValidWcId(1.5)).toBe(false);
    expect(isValidWcId('3')).toBe(false);
  });
});
