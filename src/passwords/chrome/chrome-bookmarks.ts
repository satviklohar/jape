// Reads Chrome's "Bookmarks" file (JSON). Jape's bookmarks have no folders, so folders are
// flattened. Only http(s) bookmarks are kept (no javascript:, chrome://, file://…).

import { chromeTimeToMs } from './chrome-time';

export interface ChromeBookmark {
  url: string;
  title: string;
  addedAt: number | null;
}

const ROOTS = ['bookmark_bar', 'other', 'synced'];
const MAX_DEPTH = 64;
const MAX_ITEMS = 100000;

export function parseChromeBookmarks(input: string | unknown): { bookmarks: ChromeBookmark[]; skipped: number } {
  const json = typeof input === 'string' ? JSON.parse(input) : input;
  const roots = (json as { roots?: Record<string, unknown> } | null)?.roots;
  if (!roots || typeof roots !== 'object') throw new Error("This doesn't look like a Chrome bookmarks file.");
  const bookmarks: ChromeBookmark[] = [];
  let skipped = 0;

  function walk(node: unknown, depth: number): void {
    if (!node || typeof node !== 'object' || depth > MAX_DEPTH || bookmarks.length >= MAX_ITEMS) return;
    const n = node as Record<string, unknown>;
    if (n.type === 'url') {
      const url = typeof n.url === 'string' ? n.url : '';
      if (!/^https?:\/\//i.test(url) || url.length > 8192) {
        skipped++;
        return;
      }
      const title = typeof n.name === 'string' && n.name.trim() ? n.name.trim() : url;
      bookmarks.push({ url, title, addedAt: chromeTimeToMs(n.date_added) });
    } else if (Array.isArray(n.children)) {
      for (const child of n.children) walk(child, depth + 1);
    }
  }
  for (const root of ROOTS) walk(roots[root], 0);
  return { bookmarks, skipped };
}
