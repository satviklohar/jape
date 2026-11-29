// Pure helpers for Reader view: reading-time estimate, preferences, and the srcdoc that shows the
// article. No DOM access here, so it is unit-tested in Node (tests/tools-reader.test.ts).
//
// Security model: the article is untrusted web content and Jape's UI is privileged. The article is
// only ever shown inside <iframe sandbox="" srcdoc=…> (no scripts, opaque origin, no forms, no
// popups, no top navigation). The srcdoc also carries a strict CSP of its own. Everything this
// builder writes around the article (title, byline, site name, lang, dir) is escaped here.

export type ReaderFont = 'serif' | 'sans';
export type ReaderWidth = 'narrow' | 'wide';
export type ReaderTheme = 'light' | 'sepia' | 'dark';

export interface ReaderPrefs {
  /** Index into FONT_SIZES. */
  size: number;
  font: ReaderFont;
  width: ReaderWidth;
  theme: ReaderTheme;
}

export const FONT_SIZES = [15, 16, 17, 18, 19, 20, 22, 24, 26] as const;
export const DEFAULT_SIZE = 3; // 18px

/** The sandboxed frame's own policy: images from the web, inline styles, nothing else. */
export const READER_CSP = "default-src 'none'; img-src https: http: data:; style-src 'unsafe-inline'; font-src data:";

/** The sandbox attribute value for the article frame: empty = every restriction applies. */
export const READER_SANDBOX = '';

export function defaultPrefs(dark = false): ReaderPrefs {
  return { size: DEFAULT_SIZE, font: 'serif', width: 'narrow', theme: dark ? 'dark' : 'light' };
}

/** Accepts whatever was stored (possibly garbage) and returns valid preferences. */
export function normalizePrefs(raw: unknown, fallback: ReaderPrefs = defaultPrefs()): ReaderPrefs {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const size = typeof r.size === 'number' && Number.isInteger(r.size) && r.size >= 0 && r.size < FONT_SIZES.length ? r.size : fallback.size;
  return {
    size,
    font: r.font === 'sans' || r.font === 'serif' ? r.font : fallback.font,
    width: r.width === 'wide' || r.width === 'narrow' ? r.width : fallback.width,
    theme: r.theme === 'light' || r.theme === 'sepia' || r.theme === 'dark' ? r.theme : fallback.theme,
  };
}

const CJK = /[぀-ヿ㐀-䶿一-鿿가-힯豈-﫿]/g;

/**
 * Estimated reading time in whole minutes (at least 1): ~230 words a minute for space-separated
 * scripts, ~500 characters a minute for Chinese, Japanese and Korean.
 */
export function readingMinutes(text: string | null | undefined, wpm = 230): number {
  if (!text) return 1;
  const cjk = (text.match(CJK) ?? []).length;
  const words = text.replace(CJK, ' ').split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  const minutes = words / wpm + cjk / 500;
  return Math.max(1, Math.round(minutes));
}

export function formatReadingTime(minutes: number): string {
  return `${minutes} min read`;
}

/** Escapes text for an HTML text node. */
export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Escapes text for a double-quoted HTML attribute value. */
export function escapeAttr(s: string): string {
  return escapeHtml(s).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Only well-formed language tags make it into the lang attribute. */
export function cleanLang(lang: string | null | undefined): string | null {
  const l = (lang ?? '').trim();
  return /^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8}){0,4}$/.test(l) ? l : null;
}

export function cleanDir(dir: string | null | undefined): 'ltr' | 'rtl' | null {
  const d = (dir ?? '').trim().toLowerCase();
  return d === 'ltr' || d === 'rtl' ? d : null;
}

/** "www.nytimes.com" → "nytimes.com"; "" for anything unparsable. */
export function siteFromUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

interface Palette {
  bg: string;
  text: string;
  muted: string;
  rule: string;
  link: string;
  code: string;
  mark: string;
}

export const THEMES: Record<ReaderTheme, Palette> = {
  light: { bg: '#ffffff', text: '#1d1f24', muted: '#6b7180', rule: '#e4e6eb', link: '#1f5fd1', code: '#f3f4f7', mark: '#fff1a8' },
  sepia: { bg: '#f7f0e1', text: '#3b2f22', muted: '#7d6c57', rule: '#e4d8c0', link: '#8a4b14', code: '#efe5d0', mark: '#f3dc8e' },
  dark: { bg: '#18191d', text: '#dcdde2', muted: '#9a9ea9', rule: '#2e3037', link: '#8db4ff', code: '#24262c', mark: '#5a4a12' },
};

const SERIF = '"Iowan Old Style", "Charter", "Palatino Linotype", Palatino, Georgia, "Times New Roman", serif';
const SANS = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Inter, Roboto, "Helvetica Neue", Arial, sans-serif';
const MONO = 'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace';

export function readerStyles(prefs: ReaderPrefs): string {
  const p = THEMES[prefs.theme];
  const size = FONT_SIZES[prefs.size] ?? FONT_SIZES[DEFAULT_SIZE];
  const measure = prefs.width === 'wide' ? '84ch' : '68ch';
  const body = prefs.font === 'sans' ? SANS : SERIF;
  return `
:root { color-scheme: ${prefs.theme === 'dark' ? 'dark' : 'light'}; }
* { box-sizing: border-box; }
html { background: ${p.bg}; -webkit-text-size-adjust: 100%; }
body { margin: 0; padding: 56px 28px 120px; background: ${p.bg}; color: ${p.text}; font-family: ${body}; font-size: ${size}px; line-height: 1.7; text-rendering: optimizeLegibility; -webkit-font-smoothing: antialiased; font-kerning: normal; hanging-punctuation: first; overflow-wrap: break-word; }
main { max-width: ${measure}; margin: 0 auto; }
header.jr-head { margin: 0 0 2.2em; padding-bottom: 1.6em; border-bottom: 1px solid ${p.rule}; font-family: ${SANS}; }
.jr-site { margin: 0 0 0.9em; color: ${p.muted}; font-size: 0.72em; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; }
.jr-title { margin: 0; font-family: ${body}; font-size: 2.05em; font-weight: 700; line-height: 1.18; letter-spacing: -0.015em; text-wrap: balance; }
.jr-meta { margin: 1em 0 0; color: ${p.muted}; font-size: 0.8em; line-height: 1.5; }
.jr-meta span + span::before { content: "·"; margin: 0 0.5em; }
article > :first-child { margin-top: 0; }
p, ul, ol, dl, blockquote, pre, figure, table { margin: 0 0 1.15em; }
h1, h2, h3, h4, h5, h6 { margin: 1.9em 0 0.6em; font-family: ${body}; font-weight: 700; line-height: 1.28; letter-spacing: -0.01em; text-wrap: balance; }
h1 { font-size: 1.6em; } h2 { font-size: 1.38em; } h3 { font-size: 1.18em; } h4, h5, h6 { font-size: 1em; }
a { color: ${p.link}; text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 0.18em; text-decoration-color: color-mix(in srgb, ${p.link} 45%, transparent); }
a:hover { text-decoration-color: currentColor; }
strong, b { font-weight: 700; }
ul, ol { padding-left: 1.4em; }
li { margin: 0.3em 0; }
li > p { margin: 0.3em 0; }
blockquote { margin-left: 0; margin-right: 0; padding: 0.1em 0 0.1em 1.2em; border-left: 3px solid ${p.rule}; color: color-mix(in srgb, ${p.text} 82%, ${p.bg}); font-style: italic; }
blockquote p:last-child { margin-bottom: 0; }
hr { height: 1px; margin: 2.4em 0; border: 0; background: ${p.rule}; }
img, picture, svg, video, canvas { display: block; max-width: 100%; height: auto; margin: 0 auto; border-radius: 4px; }
p img, li img, a img { display: inline-block; vertical-align: middle; }
figure { margin-left: 0; margin-right: 0; }
figure img { margin-bottom: 0.6em; }
figcaption, .caption, .wp-caption-text { color: ${p.muted}; font-family: ${SANS}; font-size: 0.76em; line-height: 1.5; text-align: center; }
code, kbd, samp { padding: 0.12em 0.35em; border-radius: 4px; background: ${p.code}; font-family: ${MONO}; font-size: 0.84em; }
pre { padding: 1em 1.1em; overflow-x: auto; border-radius: 8px; background: ${p.code}; font-family: ${MONO}; font-size: 0.8em; line-height: 1.55; white-space: pre; }
pre code { padding: 0; background: none; font-size: inherit; }
table { display: block; max-width: 100%; overflow-x: auto; border-collapse: collapse; font-family: ${SANS}; font-size: 0.84em; line-height: 1.45; }
th, td { padding: 0.5em 0.75em; border-bottom: 1px solid ${p.rule}; text-align: left; vertical-align: top; }
th { font-weight: 600; }
mark { background: ${p.mark}; color: inherit; }
sup, sub { line-height: 0; }
::selection { background: color-mix(in srgb, ${p.link} 28%, transparent); }
`;
}

export interface ReaderDocInput {
  title: string;
  byline?: string | null;
  siteName?: string | null;
  lang?: string | null;
  dir?: string | null;
  readingMinutes: number;
  /** Sanitized article HTML (serialized from an inert DOM). */
  contentHtml: string;
  prefs: ReaderPrefs;
}

/** The full srcdoc for the sandboxed article frame. */
export function buildReaderDoc(input: ReaderDocInput): string {
  const lang = cleanLang(input.lang);
  const dir = cleanDir(input.dir);
  const htmlAttrs = `${lang ? ` lang="${escapeAttr(lang)}"` : ''}${dir ? ` dir="${dir}"` : ''}`;
  const meta: string[] = [];
  if (input.byline?.trim()) meta.push(`<span>${escapeHtml(input.byline.trim())}</span>`);
  meta.push(`<span>${escapeHtml(formatReadingTime(input.readingMinutes))}</span>`);
  const site = input.siteName?.trim();
  return [
    '<!doctype html>',
    `<html${htmlAttrs}>`,
    '<head>',
    `<meta http-equiv="Content-Security-Policy" content="${escapeAttr(READER_CSP)}">`,
    '<meta charset="utf-8">',
    '<meta name="referrer" content="no-referrer">',
    '<meta name="color-scheme" content="light dark">',
    `<title>${escapeHtml(input.title)}</title>`,
    `<style>${readerStyles(input.prefs)}</style>`,
    '</head>',
    '<body>',
    '<main>',
    '<header class="jr-head">',
    site ? `<p class="jr-site">${escapeHtml(site)}</p>` : '',
    `<h1 class="jr-title">${escapeHtml(input.title)}</h1>`,
    `<p class="jr-meta">${meta.join('')}</p>`,
    '</header>',
    `<article>${input.contentHtml}</article>`,
    '</main>',
    '</body>',
    '</html>',
  ].join('\n');
}
