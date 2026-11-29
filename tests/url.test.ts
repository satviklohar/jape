import { describe, expect, it } from 'vitest';
import { cleanFavicon, clip, hostOf, isWebUrl, localDay } from '../src/core/url';

describe('url helpers', () => {
  it('accepts only http(s) URLs as web URLs', () => {
    expect(isWebUrl('https://example.com')).toBe(true);
    expect(isWebUrl('HTTP://x.y')).toBe(true);
    expect(isWebUrl('javascript:alert(1)')).toBe(false);
    expect(isWebUrl('file:///etc/passwd')).toBe(false);
    expect(isWebUrl(undefined)).toBe(false);
  });

  it('extracts host names safely', () => {
    expect(hostOf('https://mail.google.com/x')).toBe('mail.google.com');
    expect(hostOf('not a url')).toBe('');
  });

  it('keeps web favicons and small data: images only', () => {
    expect(cleanFavicon('https://a.com/f.ico')).toBe('https://a.com/f.ico');
    expect(cleanFavicon('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
    expect(cleanFavicon(`data:image/png;base64,${'A'.repeat(30000)}`)).toBeNull();
    expect(cleanFavicon('data:text/html,<script>')).toBeNull();
  });

  it('clips and formats', () => {
    expect(clip('abcdef', 3)).toBe('abc');
    expect(clip(null, 3)).toBe('');
    expect(localDay(new Date(2026, 0, 5))).toBe('2026-01-05');
  });
});
