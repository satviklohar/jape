import { Readability } from '@mozilla/readability';
import { readingMinutes, siteFromUrl } from './reader-doc';

// Turns the active page's HTML into a clean article. Runs on an inert document from DOMParser:
// nothing in it executes or loads. The result is serialized back to a string and only ever shown
// inside the sandboxed frame (see reader-doc.ts) — never inserted into Jape's own document.

export interface ReaderArticle {
  url: string;
  title: string;
  byline: string | null;
  siteName: string;
  lang: string | null;
  dir: string | null;
  excerpt: string | null;
  minutes: number;
  contentHtml: string;
}

export class NotAnArticleError extends Error {
  constructor() {
    super("This page doesn't look like an article");
  }
}

/** Fewer characters than this and it's a link list or a login page, not something to read. */
const MIN_ARTICLE_CHARS = 280;

// Removed from the article even though the frame couldn't run or load them anyway.
const STRIP = 'script, noscript, style, link, meta, base, iframe, frame, frameset, object, embed, applet, form, input, button, select, textarea, video, audio, track, dialog, template, portal, slot';

export function extractArticle(page: { url: string; title: string; html: string }): ReaderArticle {
  const doc = new DOMParser().parseFromString(page.html, 'text/html');
  // Resolve relative image and link URLs against the page, not against Jape's UI.
  for (const b of Array.from(doc.querySelectorAll('base'))) b.remove();
  const base = doc.createElement('base');
  base.setAttribute('href', page.url);
  (doc.head ?? doc.documentElement).prepend(base);

  const result = new Readability(doc, { charThreshold: 400 }).parse();
  const text = result?.textContent?.trim() ?? '';
  if (!result || !result.content || text.length < MIN_ARTICLE_CHARS) throw new NotAnArticleError();

  return {
    url: page.url,
    title: (result.title || page.title || siteFromUrl(page.url) || 'Untitled').trim(),
    byline: result.byline?.trim() || null,
    siteName: result.siteName?.trim() || siteFromUrl(page.url),
    lang: result.lang ?? null,
    dir: result.dir ?? null,
    excerpt: result.excerpt ?? null,
    minutes: readingMinutes(text),
    contentHtml: sanitizeArticle(result.content, page.url),
  };
}

/** Defence in depth on top of the sandbox + CSP: drop active content, handlers and odd URLs. */
function sanitizeArticle(html: string, pageUrl: string): string {
  const doc = new DOMParser().parseFromString(`<!doctype html><body>${html}`, 'text/html');
  const root = doc.body;
  for (const el of Array.from(root.querySelectorAll(STRIP))) el.remove();

  let page: URL | null = null;
  try {
    page = new URL(pageUrl);
  } catch {
    page = null;
  }
  const samePage = (u: URL) => !!page && u.origin === page.origin && u.pathname === page.pathname && u.search === page.search;

  for (const el of Array.from(root.querySelectorAll('*'))) {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on') || name === 'style' || name === 'srcdoc' || name === 'formaction' || name === 'ping' || name === 'target' || name === 'http-equiv') {
        el.removeAttribute(attr.name);
      } else if (/^\s*(javascript:|vbscript:|data:text\/html)/i.test(attr.value)) {
        el.removeAttribute(attr.name);
      }
    }
    if (el.tagName === 'A') {
      const href = el.getAttribute('href');
      if (!href) continue;
      let u: URL | null = null;
      try {
        u = new URL(href, pageUrl);
      } catch {
        u = null;
      }
      // Only web links (a sandboxed frame can't hand mailto: and friends to the OS anyway).
      if (!u || !['http:', 'https:'].includes(u.protocol)) {
        el.removeAttribute('href');
      } else if (samePage(u) && u.hash) {
        el.setAttribute('href', u.hash); // in-page jump: stays inside the reader
      } else {
        el.setAttribute('href', u.href);
        el.setAttribute('title', u.href);
        el.setAttribute('rel', 'noopener noreferrer');
      }
    }
    if (el.tagName === 'IMG' || el.tagName === 'SOURCE') {
      for (const a of ['src', 'srcset']) {
        const v = el.getAttribute(a);
        if (v && /^\s*(javascript|vbscript|file|blob):/i.test(v)) el.removeAttribute(a);
      }
      el.setAttribute('loading', 'lazy');
      el.setAttribute('referrerpolicy', 'no-referrer');
    }
  }
  return root.innerHTML;
}
