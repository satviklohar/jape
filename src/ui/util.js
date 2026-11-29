'use strict';

// Small helpers shared by tabs.js, features.js and app.js.

const APP_NAME = 'Jape';
const SEARCH_ENGINES = {
  google: { name: 'Google', url: 'https://www.google.com/search?q=' },
  duckduckgo: { name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=' },
  bing: { name: 'Bing', url: 'https://www.bing.com/search?q=' },
  brave: { name: 'Brave Search', url: 'https://search.brave.com/search?q=' },
  ecosia: { name: 'Ecosia', url: 'https://www.ecosia.org/search?q=' },
  startpage: { name: 'Startpage', url: 'https://www.startpage.com/do/search?q=' },
  yahoo: { name: 'Yahoo', url: 'https://search.yahoo.com/search?p=' },
  qwant: { name: 'Qwant', url: 'https://www.qwant.com/?q=' },
  mojeek: { name: 'Mojeek', url: 'https://www.mojeek.com/search?q=' },
};

// Search shortcuts: "yt lofi beats" searches YouTube, "@wiki paris" searches Wikipedia. Keywords are
// distinctive on purpose, so ordinary searches ("a quick question") are never hijacked. Your own
// shortcuts (Settings → Search) are loaded below and take precedence.
const BUILTIN_SHORTCUTS = [
  { key: 'yt', name: 'YouTube', url: 'https://www.youtube.com/results?search_query=%s' },
  { key: 'gh', name: 'GitHub', url: 'https://github.com/search?q=%s' },
  { key: 'wiki', name: 'Wikipedia', url: 'https://en.wikipedia.org/w/index.php?search=%s' },
  { key: 'maps', name: 'Google Maps', url: 'https://www.google.com/maps/search/%s' },
  { key: 'img', name: 'Google Images', url: 'https://www.google.com/search?tbm=isch&q=%s' },
  { key: 'amz', name: 'Amazon', url: 'https://www.amazon.com/s?k=%s' },
  { key: 'reddit', name: 'Reddit', url: 'https://www.reddit.com/search/?q=%s' },
  { key: 'stack', name: 'Stack Overflow', url: 'https://stackoverflow.com/search?q=%s' },
  { key: 'npm', name: 'npm', url: 'https://www.npmjs.com/search?q=%s' },
  { key: 'mdn', name: 'MDN Web Docs', url: 'https://developer.mozilla.org/en-US/search?q=%s' },
  { key: 'tr', name: 'Google Translate', url: 'https://translate.google.com/?sl=auto&tl=en&text=%s&op=translate' },
  { key: 'ddg', name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=%s' },
];
let customShortcuts = [];
const loadSearchShortcuts = () =>
  window.japeApi?.invoke('search:list').then((list) => (customShortcuts = Array.isArray(list) ? list : [])).catch(() => {});
loadSearchShortcuts();

/** "yt cats" → the YouTube search URL; null when the input doesn't start with a shortcut. */
function shortcutUrl(input) {
  const m = /^@?([a-z0-9][a-z0-9-]{0,11})\s+(.+)$/i.exec(input);
  if (!m) return null;
  const key = m[1].toLowerCase();
  const sc = customShortcuts.find((s) => s.key === key) ?? BUILTIN_SHORTCUTS.find((s) => s.key === key);
  return sc ? sc.url.replace('%s', encodeURIComponent(m[2].trim())) : null;
}

const $ = (id) => document.getElementById(id);

// h('div', { className: 'x', onclick }, child, 'text') — builds DOM without innerHTML, so text from
// web pages (titles, URLs) can never inject markup.
function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.flat().filter((c) => c != null && c !== false));
  return node;
}

// Icons are fixed strings written here, never page content, so innerHTML is safe for them.
const ICON_PATHS = {
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.5 3.5 5.5 3.5 8.5s-1 6-3.5 8.5c-2.5-2.5-3.5-5.5-3.5-8.5s1-6 3.5-8.5z"/>',
  close: '<path d="M18 6L6 18M6 6l12 12"/>',
  speaker: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',
  muted: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  tab: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="M3.5 9.5h17"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  bookmark: '<path d="M6.5 3.5h11v17l-5.5-3.8-5.5 3.8z"/>',
  bolt: '<path d="M13 3L5 13.5h6L10 21l8-10.5h-6z"/>',
  calc: '<rect x="5" y="3.5" width="14" height="17" rx="2.5"/><path d="M8.5 7.5h7M8.5 12h.01M12 12h.01M15.5 12h.01M8.5 16h.01M12 16h.01M15.5 16h.01"/>',
  file: '<path d="M6 3.5h8l4 4v13H6z"/><path d="M14 3.5v4h4"/>',
  folder: '<path d="M3.5 7a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
  moon: '<path d="M20 13.2A8 8 0 1 1 10.8 4a6.2 6.2 0 0 0 9.2 9.2z"/>',
  private: '<circle cx="6.5" cy="14.5" r="3.5"/><circle cx="17.5" cy="14.5" r="3.5"/><path d="M10 14.5h4M3 13l2.5-6h3M21 13l-2.5-6h-3"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  reader: '<path d="M4 5.5h6a2 2 0 0 1 2 2V19a1.5 1.5 0 0 0-1.5-1.5H4zM20 5.5h-6a2 2 0 0 0-2 2V19a1.5 1.5 0 0 1 1.5-1.5H20z"/>',
  camera: '<path d="M4 8.5a2 2 0 0 1 2-2h2l1.5-2h5L16 6.5h2a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><circle cx="12" cy="12.5" r="3.5"/>',
  fullpage: '<rect x="6" y="3.5" width="12" height="17" rx="2"/><path d="M9 8h6M9 11.5h6M9 15h4"/>',
  peek: '<path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
  panels: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M14.5 4.5v15M17 8.5h1M17 11.5h1"/>',
  target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="0.8"/>',
  split: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M12 4.5v15"/>',
  focus: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  note: '<path d="M5 4.5h10l4 4v11H5z"/><path d="M15 4.5v4h4"/>',
  pip: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><rect x="11.5" y="11.5" width="7" height="5.5" rx="1"/>',
  phone: '<rect x="7" y="3" width="10" height="18" rx="2.5"/><path d="M11 17.5h2"/>',
  gauge: '<path d="M4.5 16a7.5 7.5 0 1 1 15 0"/><path d="M12 16l3.5-4.5"/>',
};

function icon(name, className = '') {
  const span = h('span', { className: `svg-icon ${className}`.trim() });
  span.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON_PATHS[name] ?? ''}</svg>`;
  return span;
}

const isWebUrl = (url) => /^https?:\/\//i.test(String(url ?? ''));

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

// Turns what someone typed into a URL: a web address, localhost, or a search.
function toUrl(input, engine = 'google') {
  const s = String(input ?? '').trim();
  if (!s) return null;
  if (/^https?:\/\//i.test(s) || /^(about|file):/i.test(s)) return s;
  if (/^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?(\/|$)/i.test(s)) return `http://${s}`;
  if (!/\s/.test(s) && /^[^\s/]+\.[a-z]{2,}(:\d+)?(\/.*)?$/i.test(s)) return `https://${s}`;
  return shortcutUrl(s) ?? searchUrl(s, engine);
}

const looksLikeUrl = (input) => !toUrl(input)?.startsWith(SEARCH_ENGINES.google.url);
const searchUrl = (query, engine = 'google') => (SEARCH_ENGINES[engine] ?? SEARCH_ENGINES.google).url + encodeURIComponent(query);

// A site's logo, falling back to its first letter when there's no image or it fails to load.
function siteIcon(favicon, label, url) {
  const letter = () =>
    h('span', { className: 'site-icon letter' }, (label || hostOf(url) || '•').trim().charAt(0).toUpperCase());
  let src = favicon;
  if (!src && isWebUrl(url)) src = `${new URL(url).origin}/favicon.ico`;
  if (!src) return letter();
  const img = h('img', { className: 'site-icon', alt: '', src, draggable: false });
  img.addEventListener('error', () => img.replaceWith(letter()), { once: true });
  return img;
}

function formatDuration(seconds) {
  const mins = Math.round(seconds / 60);
  if (mins < 1) return '<1m';
  if (mins < 60) return `${mins}m`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** i).toFixed(i ? 1 : 0)} ${units[i]}`;
}

function dayLabel(ts) {
  const d = new Date(ts);
  const startOfToday = new Date().setHours(0, 0, 0, 0);
  if (ts >= startOfToday) return 'Today';
  if (ts >= startOfToday - 86400000) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
}

const timeLabel = (ts) => new Date(ts).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

function debounce(fn, ms) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

// Every word of the query must appear somewhere in the text.
function matches(query, ...fields) {
  const hay = fields.join(' ').toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((word) => hay.includes(word));
}

// A tiny calculator for the command bar: + - * / % ^ and parentheses. (eval is blocked by the CSP,
// and shouldn't be used for this anyway.) Returns null when the text isn't a sum.
function calculate(text) {
  const src = text.replace(/,/g, '').replace(/×/g, '*').replace(/÷/g, '/').trim();
  if (!/^[\d\s.+\-*/%^()]+$/.test(src) || !/\d/.test(src) || !/[+\-*/%^]/.test(src.replace(/^-/, ''))) return null;
  const tokens = src.match(/\d*\.?\d+|[+\-*/%^()]/g);
  let i = 0;
  const peek = () => tokens[i];
  const next = () => tokens[i++];
  function expr() {
    let v = term();
    while (peek() === '+' || peek() === '-') v = next() === '+' ? v + term() : v - term();
    return v;
  }
  function term() {
    let v = power();
    while (['*', '/', '%'].includes(peek())) {
      const op = next();
      const r = power();
      v = op === '*' ? v * r : op === '/' ? v / r : v % r;
    }
    return v;
  }
  function power() {
    const base = unary();
    return peek() === '^' ? (next(), base ** power()) : base;
  }
  function unary() {
    if (peek() === '-') return next(), -unary();
    if (peek() === '+') return next(), unary();
    if (peek() === '(') {
      next();
      const v = expr();
      if (next() !== ')') throw new Error('unbalanced');
      return v;
    }
    const n = Number(next());
    if (Number.isNaN(n)) throw new Error('not a number');
    return n;
  }
  try {
    const value = expr();
    if (i !== tokens.length || !Number.isFinite(value)) return null;
    return Math.round(value * 1e10) / 1e10;
  } catch {
    return null;
  }
}
