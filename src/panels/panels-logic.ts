// Pure logic for Web panels: validating and editing the pinned list. No Electron imports, so the
// main process and the UI share it and it's unit-tested (tests/panels.test.ts).

export interface WebPanel {
  id: string;
  name: string;
  url: string;
}

export const MAX_PANELS = 12;
export const MAX_NAME = 40;
const MAX_URL = 2048;

export const PANEL_SUGGESTIONS: { name: string; url: string }[] = [
  { name: 'WhatsApp', url: 'https://web.whatsapp.com/' },
  { name: 'Slack', url: 'https://app.slack.com/' },
  { name: 'Google Calendar', url: 'https://calendar.google.com/' },
  { name: 'Gmail', url: 'https://mail.google.com/' },
  { name: 'ChatGPT', url: 'https://chatgpt.com/' },
  { name: 'Claude', url: 'https://claude.ai/' },
  { name: 'Notion', url: 'https://www.notion.so/' },
  { name: 'Spotify', url: 'https://open.spotify.com/' },
];

/**
 * "web.whatsapp.com" → "https://web.whatsapp.com/". Only http(s) pages with a real host; no
 * user:password@ in the URL. Throws a message the UI can show.
 */
export function normalizePanelUrl(input: unknown): string {
  let value = String(input ?? '').trim();
  if (!value) throw new Error('Enter the address of the site.');
  if (value.length > MAX_URL) throw new Error('That address is too long.');
  if (!/^[a-z][a-z0-9+.-]*:/i.test(value)) value = `https://${value}`;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('That doesn’t look like a web address.');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Only web pages (http or https) can be panels.');
  if (url.username || url.password) throw new Error('Addresses with a username or password can’t be panels.');
  const host = url.hostname;
  if (!host || (!host.includes('.') && host !== 'localhost')) throw new Error('That doesn’t look like a web address.');
  return url.href;
}

export function hostLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/** Trimmed name (spaces collapsed); the site's host when empty. Throws when over MAX_NAME. */
export function cleanPanelName(input: unknown, url: string): string {
  const name = String(input ?? '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
  if (name.length > MAX_NAME) throw new Error(`Keep the name to ${MAX_NAME} characters or fewer.`);
  return name || hostLabel(url).slice(0, MAX_NAME);
}

const isId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v);

/** Reads a stored list, dropping anything invalid (bad URL, duplicate id, over the limit). */
export function sanitizePanels(raw: unknown): WebPanel[] {
  if (!Array.isArray(raw)) return [];
  const out: WebPanel[] = [];
  for (const item of raw) {
    if (out.length >= MAX_PANELS) break;
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    if (!isId(r.id) || out.some((p) => p.id === r.id)) continue;
    try {
      const url = normalizePanelUrl(r.url);
      out.push({ id: r.id, name: cleanPanelName(r.name, url), url });
    } catch {
      // skip
    }
  }
  return out;
}

export function addPanel(list: WebPanel[], input: unknown, id: string): WebPanel[] {
  if (list.length >= MAX_PANELS) throw new Error(`You can pin up to ${MAX_PANELS} panels. Remove one to add another.`);
  if (!isId(id)) throw new Error('Invalid panel id.');
  const r = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const url = normalizePanelUrl(r.url);
  const name = cleanPanelName(r.name, url);
  const same = list.find((p) => p.url === url);
  if (same) throw new Error(`${same.name} is already pinned.`);
  return [...list, { id, name, url }];
}

export function updatePanel(list: WebPanel[], id: unknown, patch: unknown): WebPanel[] {
  const index = list.findIndex((p) => p.id === id);
  if (index < 0) throw new Error('That panel no longer exists.');
  const r = (patch && typeof patch === 'object' ? patch : {}) as Record<string, unknown>;
  const old = list[index];
  const url = r.url === undefined ? old.url : normalizePanelUrl(r.url);
  const name = r.name === undefined ? old.name : cleanPanelName(r.name, url);
  const clash = list.find((p) => p.id !== old.id && p.url === url);
  if (clash) throw new Error(`${clash.name} is already pinned.`);
  const next = [...list];
  next[index] = { ...old, name, url };
  return next;
}

export function removePanel(list: WebPanel[], id: unknown): WebPanel[] {
  return list.filter((p) => p.id !== id);
}

/** Puts panels in the order of `ids`, which must name every panel exactly once. */
export function reorderPanels(list: WebPanel[], ids: unknown): WebPanel[] {
  if (!Array.isArray(ids) || ids.length !== list.length || new Set(ids).size !== ids.length) throw new Error('The new order doesn’t match your panels.');
  return ids.map((id) => {
    const panel = list.find((p) => p.id === id);
    if (!panel) throw new Error('The new order doesn’t match your panels.');
    return panel;
  });
}

/** Moves one panel by `delta` places (−1 up, +1 down); returns the new order of ids. */
export function movedIds(list: WebPanel[], id: string, delta: number): string[] {
  const ids = list.map((p) => p.id);
  const from = ids.indexOf(id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= ids.length) return ids;
  ids.splice(to, 0, ...ids.splice(from, 1));
  return ids;
}

export const faviconUrl = (url: string): string => `https://www.google.com/s2/favicons?domain=${encodeURIComponent(hostLabel(url))}&sz=64`;
