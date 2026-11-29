import { describe, expect, it } from 'vitest';
import {
  buildReaderDoc,
  cleanDir,
  cleanLang,
  defaultPrefs,
  escapeAttr,
  escapeHtml,
  FONT_SIZES,
  normalizePrefs,
  READER_CSP,
  READER_SANDBOX,
  readingMinutes,
  siteFromUrl,
} from '../src/renderer/tools/reader/reader-doc';

const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');

describe('reading time', () => {
  it('estimates ~230 words a minute, at least one minute', () => {
    expect(readingMinutes('')).toBe(1);
    expect(readingMinutes(null)).toBe(1);
    expect(readingMinutes(words(50))).toBe(1);
    expect(readingMinutes(words(230))).toBe(1);
    expect(readingMinutes(words(1150))).toBe(5);
    expect(readingMinutes(words(2300))).toBe(10);
  });

  it('ignores punctuation-only tokens and counts CJK by characters', () => {
    expect(readingMinutes(`${words(460)} — — · ... !!`)).toBe(2);
    expect(readingMinutes('漢'.repeat(1500))).toBe(3);
  });
});

describe('reader preferences', () => {
  it('defaults follow the app theme', () => {
    expect(defaultPrefs(false).theme).toBe('light');
    expect(defaultPrefs(true).theme).toBe('dark');
  });

  it('rejects garbage from storage field by field', () => {
    const fallback = defaultPrefs();
    expect(normalizePrefs(null)).toEqual(fallback);
    expect(normalizePrefs('x')).toEqual(fallback);
    expect(normalizePrefs({ size: 99, font: 'comic', width: 'huge', theme: 'neon' })).toEqual(fallback);
    expect(normalizePrefs({ size: 1.5 }).size).toBe(fallback.size);
    expect(normalizePrefs({ size: 0, font: 'sans', width: 'wide', theme: 'sepia' })).toEqual({ size: 0, font: 'sans', width: 'wide', theme: 'sepia' });
    expect(normalizePrefs({ size: FONT_SIZES.length - 1 }).size).toBe(FONT_SIZES.length - 1);
  });
});

describe('escaping', () => {
  it('escapes text and attribute contexts', () => {
    expect(escapeHtml('<b>&</b>')).toBe('&lt;b&gt;&amp;&lt;/b&gt;');
    expect(escapeAttr(`"><script>'`)).toBe('&quot;&gt;&lt;script&gt;&#39;');
  });

  it('only lets well-formed lang/dir values through', () => {
    expect(cleanLang('en-GB')).toBe('en-GB');
    expect(cleanLang('en" onload="x')).toBeNull();
    expect(cleanLang('')).toBeNull();
    expect(cleanDir('RTL')).toBe('rtl');
    expect(cleanDir('auto" x')).toBeNull();
    expect(siteFromUrl('https://www.example.com/a')).toBe('example.com');
    expect(siteFromUrl('nope')).toBe('');
  });
});

describe('reader srcdoc', () => {
  const base = {
    title: 'Hello',
    byline: 'Ada',
    siteName: 'Example',
    lang: 'en',
    dir: 'ltr',
    readingMinutes: 4,
    contentHtml: '<p>Body text</p>',
    prefs: defaultPrefs(),
  };

  it('starts with the strict CSP before any content', () => {
    const doc = buildReaderDoc(base);
    const csp = doc.indexOf('http-equiv="Content-Security-Policy"');
    expect(csp).toBeGreaterThan(-1);
    expect(csp).toBeLessThan(doc.indexOf('<body>'));
    expect(csp).toBeLessThan(doc.indexOf('<title>'));
    expect(doc).toContain(`content="${READER_CSP.replace(/'/g, '&#39;')}"`);
    expect(READER_CSP).toContain("default-src 'none'");
    expect(READER_CSP).not.toMatch(/script-src|unsafe-eval/);
    expect(doc).toContain('<meta name="referrer" content="no-referrer">');
  });

  it('uses an empty sandbox (no scripts, same-origin, forms or popups)', () => {
    expect(READER_SANDBOX).toBe('');
  });

  it('escapes everything it writes around the article', () => {
    const doc = buildReaderDoc({
      ...base,
      title: '</title><script>alert(1)</script>',
      byline: '<img src=x onerror=alert(1)>',
      siteName: '"><iframe src="https://evil">',
      lang: '" onload="alert(1)',
      dir: 'rtl" onload="x',
    });
    expect(doc).not.toContain('<script>');
    expect(doc).not.toContain('<img src=x');
    expect(doc).not.toContain('<iframe');
    expect(doc).toContain('&lt;/title&gt;&lt;script&gt;');
    expect(doc).toMatch(/<html>/); // bad lang/dir dropped entirely
  });

  it('keeps lang and dir when valid, and shows byline and reading time', () => {
    const doc = buildReaderDoc(base);
    expect(doc).toContain('<html lang="en" dir="ltr">');
    expect(doc).toContain('<span>Ada</span><span>4 min read</span>');
    expect(doc).toContain('<article><p>Body text</p></article>');
  });

  it('applies typography preferences', () => {
    const serif = buildReaderDoc(base);
    expect(serif).toContain('max-width: 68ch');
    expect(serif).toContain('line-height: 1.7');
    expect(serif).toContain(`font-size: ${FONT_SIZES[base.prefs.size]}px`);
    const wide = buildReaderDoc({ ...base, prefs: { size: 0, font: 'sans', width: 'wide', theme: 'dark' } });
    expect(wide).toContain('max-width: 84ch');
    expect(wide).toContain('font-size: 15px');
    expect(wide).toContain('#18191d');
    expect(wide).toContain('color-scheme: dark');
    expect(serif).toMatch(/img, picture[^{]*\{[^}]*max-width: 100%/);
  });
});
