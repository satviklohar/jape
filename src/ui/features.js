'use strict';

// Everything around the tabs: start page, side panels, find, command bar, Site Time, notes,
// settings, sign-in.

const QUICK_LINKS = [
  { title: 'Google', url: 'https://www.google.com', icon: 'icons/google.png' },
  { title: 'YouTube', url: 'https://www.youtube.com', icon: 'icons/youtube.png' },
  { title: 'Wikipedia', url: 'https://www.wikipedia.org', icon: 'icons/wikipedia.png' },
  { title: 'GitHub', url: 'https://github.com', icon: 'icons/github.png' },
  { title: 'Reddit', url: 'https://www.reddit.com', icon: 'icons/reddit.png' },
  { title: 'Gmail', url: 'https://mail.google.com', icon: 'icons/gmail.png' },
];

const ui = {
  search: $('search'),
  quickLinks: $('quick-links'),
  timeList: $('time-list'),
  timeTotal: $('time-total'),
  recentList: $('recent-list'),
  homeBookmarks: $('home-bookmarks'),
  panelBookmarks: $('panel-bookmarks'),
  historyList: $('history-list'),
  historySearch: $('history-search'),
  downloadList: $('download-list'),
  downloadsBtn: $('downloads-btn'),
  notesHost: $('notes-host'),
  notesText: $('notes-text'),
  notesSaved: $('notes-saved'),
  notesList: $('notes-list'),
  findBar: $('find-bar'),
  findInput: $('find-input'),
  findCount: $('find-count'),
  palette: $('palette'),
  paletteInput: $('palette-input'),
  paletteResults: $('palette-results'),
  statusUrl: $('status-url'),
  toast: $('toast'),
  welcome: $('welcome'),
  welcomeEmail: $('welcome-email'),
  welcomeError: $('welcome-error'),
  setupDots: $('setup-dots'),
  googleBtn: $('google-btn'),
  googleBtnText: $('google-btn-text'),
  googleError: $('google-error'),
  googleFound: $('google-found'),
  linkGoogleBtn: $('link-google-btn'),
  profileBtn: $('profile-btn'),
  settingsAvatar: $('settings-avatar'),
  settingsName: $('settings-name'),
  settingsEmail: $('settings-email'),
};

// ---------- small UI bits ----------

let toastTimer;
function toast(message) {
  ui.toast.textContent = message;
  ui.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ui.toast.classList.remove('show'), 2200);
}

function showStatusUrl(url) {
  ui.statusUrl.textContent = url;
  ui.statusUrl.classList.toggle('show', !!url);
}

function linkRow(item, { meta, onRemove } = {}) {
  return h(
    'li',
    {},
    h(
      'button',
      { className: 'link', title: item.url, onclick: () => navigate(item.url) },
      siteIcon(item.favicon, item.title, item.url),
      h('span', { className: 'link-text' }, h('span', { className: 'link-title' }, item.title || hostOf(item.url) || item.url), h('span', { className: 'link-meta' }, meta ?? hostOf(item.url))),
    ),
    onRemove && h('button', { className: 'icon-btn small row-remove', title: 'Remove', onclick: onRemove }, icon('close')),
  );
}

const emptyRow = (text) => h('li', { className: 'empty' }, text);

// ---------- start page ----------

function renderQuickLinks() {
  ui.quickLinks.replaceChildren(
    ...QUICK_LINKS.map((q) =>
      h('button', { className: 'tile', title: q.url, onclick: () => navigate(q.url) }, h('span', { className: 'badge' }, h('img', { src: q.icon, alt: '' })), h('span', {}, q.title)),
    ),
  );
}

function displayName(profile) {
  const fromName = (profile?.name ?? '').trim().split(/\s+/)[0];
  if (fromName) return fromName;
  const first = (profile?.email ?? '').split('@')[0].split(/[._+-]/)[0];
  return /^[a-z]{2,}$/i.test(first) ? first[0].toUpperCase() + first.slice(1) : '';
}

function renderStart() {
  const hour = new Date().getHours();
  const part = hour < 5 ? 'Good night' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const name = displayName(state.profile);
  $('greeting-text').textContent = name ? `${part}, ${name}` : part;
  $('greeting-date').textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  ui.search.value = '';
  renderSiteTime();
  renderRecent();
  renderBookmarks();
  requestAnimationFrame(() => {
    if (!document.body.classList.contains('on-start') || !ui.welcome.hidden || !ui.palette.hidden) return;
    if (activeTab()?.private) {
      $('private-search').value = '';
      $('private-search').focus();
    } else {
      ui.search.focus();
    }
  });
}

const faviconForHost = (host) => state.history.find((h) => h.favicon && hostOf(h.url) === host)?.favicon;

// Site Time: where your time went today, privately, on this computer.
function renderSiteTime() {
  const entries = Object.entries(state.siteTimeToday).sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((sum, [, s]) => sum + s, 0);
  ui.timeTotal.textContent = total ? `${formatDuration(total)} total` : '';
  if (!entries.length) {
    ui.timeList.replaceChildren(emptyRow('Browse a bit and Jape will show where your time goes today. It stays private, on this computer.'));
    return;
  }
  const max = entries[0][1];
  ui.timeList.replaceChildren(
    ...entries.slice(0, 5).map(([host, secs]) =>
      h(
        'li',
        {},
        h(
          'button',
          { className: 'time-row', title: `Open ${host}`, onclick: () => navigate(`https://${host}`) },
          siteIcon(faviconForHost(host), host, `https://${host}`),
          h('span', { className: 'time-host' }, host),
          h('span', { className: 'time-bar' }, h('i', { style: `width:${Math.max(4, (secs / max) * 100)}%` })),
          h('span', { className: 'time-value' }, formatDuration(secs)),
        ),
      ),
    ),
  );
}

function renderRecent() {
  const seen = new Set();
  const recent = [];
  for (const item of state.history) {
    const host = hostOf(item.url);
    if (seen.has(host)) continue;
    seen.add(host);
    recent.push(item);
    if (recent.length === 5) break;
  }
  ui.recentList.replaceChildren(
    ...(recent.length ? recent.map((item) => linkRow(item, { meta: `${hostOf(item.url)} · ${timeLabel(item.visitedAt)}` })) : [emptyRow('Sites you visit will show up here.')]),
  );
}

// ---------- bookmarks ----------

function renderBookmarks() {
  const rows = (removable) =>
    state.bookmarks.length
      ? state.bookmarks.map((b) => linkRow(b, { onRemove: removable && (() => removeBookmark(b.url)) }))
      : [emptyRow('No bookmarks yet. Click ☆ in the address bar to save a page.')];
  ui.homeBookmarks.replaceChildren(...rows(false));
  ui.panelBookmarks.replaceChildren(...rows(true));
}

async function toggleBookmark() {
  const tab = activeTab();
  if (el.star.disabled || !tab) return;
  if (state.bookmarks.some((b) => b.url === tab.url)) {
    state.bookmarks = await window.jape.removeBookmark(tab.url);
    toast('Bookmark removed');
  } else {
    state.bookmarks = await window.jape.addBookmark({ url: tab.url, title: tab.title, favicon: tab.favicon });
    toast('Bookmarked');
  }
  renderBookmarks();
  updateToolbar();
}

async function removeBookmark(url) {
  state.bookmarks = await window.jape.removeBookmark(url);
  renderBookmarks();
  updateToolbar();
}

// ---------- side panels ----------

let openPanelName = null;

function openPanel(name) {
  openPanelName = name;
  for (const panel of document.querySelectorAll('.panel')) panel.classList.toggle('open', panel.dataset.name === name);
  for (const btn of document.querySelectorAll('[data-panel]')) btn.classList.toggle('selected', btn.dataset.panel === name);
  if (name === 'history') {
    ui.historySearch.value = '';
    renderHistory();
    ui.historySearch.focus();
  } else if (name === 'bookmarks') {
    renderBookmarks();
  } else if (name === 'downloads') {
    renderDownloads();
    refreshDownloads(); // notices files deleted since
    ui.downloadsBtn.classList.remove('has-dot');
  } else if (name === 'notes') {
    loadNotes();
  } else if (name === 'settings') {
    syncSettings();
  }
}

function togglePanel(name) {
  if (openPanelName === name) closePanels();
  else openPanel(name);
}

function closePanels() {
  openPanelName = null;
  for (const panel of document.querySelectorAll('.panel')) panel.classList.remove('open');
  for (const btn of document.querySelectorAll('[data-panel]')) btn.classList.remove('selected');
}

// Called whenever the active tab switches or its page changes.
function onActivePageChanged() {
  if (openPanelName === 'notes') loadNotes();
}

// ---------- history ----------

function renderHistory() {
  const query = ui.historySearch.value.trim();
  const items = (query ? state.history.filter((h) => matches(query, h.title, h.url)) : state.history).slice(0, 300);
  if (!items.length) {
    ui.historyList.replaceChildren(h('p', { className: 'muted empty-note' }, query ? 'Nothing in your history matches that.' : 'Your browsing history is empty.'));
    return;
  }
  const groups = [];
  for (const item of items) {
    const label = dayLabel(item.visitedAt);
    if (groups.at(-1)?.label !== label) groups.push({ label, items: [] });
    groups.at(-1).items.push(item);
  }
  ui.historyList.replaceChildren(
    ...groups.map((g) =>
      h(
        'section',
        { className: 'history-group' },
        h('h3', { className: 'sub-head' }, g.label),
        h(
          'ul',
          { className: 'link-list' },
          g.items.map((item) =>
            linkRow(item, {
              meta: `${timeLabel(item.visitedAt)} · ${hostOf(item.url)}`,
              onRemove: async () => {
                state.history = await window.jape.removeHistory(item.visitedAt);
                renderHistory();
              },
            }),
          ),
        ),
      ),
    ),
  );
}

async function clearHistory() {
  if (!confirm('Clear all browsing history and Site Time? This can’t be undone.')) return;
  state.history = await window.jape.clearHistory();
  state.siteTimeToday = {};
  renderHistory();
  renderStart();
  toast('History cleared');
}

// ---------- downloads ----------

// Every download of this launch plus the saved history (main keeps the list; this mirrors it in
// state.downloads). Rows are kept and updated in place while bytes arrive, so a button never
// disappears from under the pointer mid-click.

// Icons only the downloads list uses (fixed strings, never page content).
const DOWNLOAD_ICONS = {
  pause: '<path d="M9 6.5v11M15 6.5v11"/>',
  play: '<path d="M8.5 6v12l9.5-6z"/>',
  retry: '<path d="M4.5 12a7.5 7.5 0 1 0 2.3-5.4"/><path d="M4.5 4.5V9H9"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.1 1.1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.1-1.1"/>',
  unlist: '<path d="M4 6.5h12M4 12h8M4 17.5h6"/><path d="M15 14l5 5M20 14l-5 5"/>',
  finder: '<path d="M3.5 7a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/><path d="M12 11v5M9.5 13.5L12 16l2.5-2.5"/>',
};

function downloadIcon(name) {
  const span = h('span', { className: 'svg-icon' });
  span.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${DOWNLOAD_ICONS[name] ?? ''}</svg>`;
  return span;
}

/** Sizes as Finder shows them: 1 KB = 1000 bytes, "12.3 MB", "80 MB". */
function downloadBytes(n) {
  if (!(n > 0)) return '0 bytes';
  if (n < 1000) return `${n} ${n === 1 ? 'byte' : 'bytes'}`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1000;
  let i = 0;
  while (v >= 999.5 && i < units.length - 1) {
    v /= 1000;
    i++;
  }
  return `${v >= 100 ? Math.round(v) : Math.round(v * 10) / 10} ${units[i]}`;
}

function downloadTimeLeft(seconds) {
  if (seconds == null) return '';
  if (seconds < 60) return `${Math.max(1, seconds)} sec left`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} min left`;
  const hours = Math.floor(seconds / 3600);
  const mins = Math.round((seconds % 3600) / 60);
  return mins ? `${hours} hr ${mins} min left` : `${hours} hr left`;
}

/** What a download is, for the filter, the styling and which buttons it gets. */
function downloadKind(d) {
  if (d.state === 'progressing') return d.awaitingDecision ? 'waiting' : d.paused ? 'paused' : 'active';
  if (d.state === 'interrupted') return d.live ? 'stalled' : 'failed';
  if (d.state === 'completed') return d.deleted ? 'deleted' : 'done';
  return 'cancelled';
}

const DOWNLOAD_FILTERS = {
  all: () => true,
  active: (k) => k === 'active' || k === 'paused' || k === 'waiting' || k === 'stalled',
  done: (k) => k === 'done' || k === 'deleted',
  failed: (k) => k === 'failed' || k === 'cancelled',
};
let downloadFilter = 'all';
const downloadRows = new Map(); // id → { li, shape, name, bar, meta, thumb }
const downloadThumbs = new Map(); // id → the file's own icon (data URL), for finished files
const downloadThumbAsked = new Set();

function downloadSize(d) {
  if (d.total) return `${downloadBytes(d.received)} of ${downloadBytes(d.total)}`;
  return downloadBytes(d.received);
}

function downloadStatus(d) {
  switch (downloadKind(d)) {
    case 'waiting':
      return ['Waiting for your decision', d.total ? downloadBytes(d.total) : ''];
    case 'paused':
      return ['Paused', downloadSize(d)];
    case 'active':
      if (!d.received) return ['Starting…'];
      return [downloadSize(d), d.speed ? `${downloadBytes(d.speed)}/s` : '', downloadTimeLeft(d.eta)];
    case 'stalled':
      return [`Interrupted — ${d.error || 'Network error'}`, downloadSize(d)];
    case 'failed':
      return [`Failed — ${d.error || 'Network error'}`];
    case 'cancelled':
      return [d.discarded ? 'Discarded' : 'Cancelled'];
    case 'deleted':
      return ['Deleted'];
    default:
      return [downloadBytes(d.total || d.received), d.host];
  }
}

const canRetry = (d) => /^https?:\/\//i.test(d.url || '');

function onDownload(info) {
  const previous = state.downloads.get(info.id);
  state.downloads.set(info.id, info);
  const isNew = !previous || previous.startedAt !== info.startedAt; // a retry starts over
  if (isNew) downloadThumbAsked.delete(info.id);
  if (isNew && info.state === 'progressing' && !info.awaitingDecision) toast(`Downloading ${info.filename}`);
  if (info.state === 'completed' && previous?.state !== 'completed' && !info.awaitingDecision) {
    toast(`Downloaded ${info.filename}`);
    if (openPanelName !== 'downloads') ui.downloadsBtn.classList.add('has-dot');
  }
  if (info.state === 'interrupted' && !info.live && previous?.live) toast(`Download failed: ${info.filename}`);
  updateDownloadsButton();
  if (openPanelName === 'downloads') renderDownloads();
}

function updateDownloadsButton() {
  const active = [...state.downloads.values()].filter((d) => d.state === 'progressing').length;
  ui.downloadsBtn.classList.toggle('busy', active > 0);
  ui.downloadsBtn.title = active ? `Downloads — ${active} in progress (⇧⌘J)` : 'Downloads (⇧⌘J)';
}

/** Fetches the list from main again (it also notices files that were deleted meanwhile). */
async function refreshDownloads() {
  const list = await window.jape.listDownloads();
  const ids = new Set(list.map((d) => d.id));
  for (const id of state.downloads.keys()) if (!ids.has(id)) state.downloads.delete(id);
  for (const d of list) state.downloads.set(d.id, d);
  updateDownloadsButton();
  if (openPanelName === 'downloads') renderDownloads();
}

async function downloadAct(id, act) {
  const res = await window.jape.downloadAction(id, act);
  if (act === 'copy' && res?.ok) toast('Link copied');
  else if (act === 'remove' && res?.ok) {
    state.downloads.delete(id);
    renderDownloads();
    updateDownloadsButton();
  } else if (res?.error === 'deleted') toast('That file was moved or deleted');
  else if (res?.error) toast(res.error);
  else if (!res?.ok) refreshDownloads(); // the list was out of date
}

async function decideDownload(id, decision) {
  const d = state.downloads.get(id);
  const res = await window.japeApi.invoke('sec:downloadDecision', id, decision).catch(() => null);
  if (res?.ok) toast(decision === 'keep' ? `Downloading ${d?.filename ?? 'file'}` : `Discarded ${d?.filename ?? 'file'}`);
  else refreshDownloads();
}

async function clearDownloads() {
  const list = await window.jape.clearDownloads();
  state.downloads = new Map(list.map((d) => [d.id, d]));
  renderDownloads();
  updateDownloadsButton();
  toast('Download list cleared. Your files are still in Downloads.');
}

function downloadButton(name, title, onclick, extra = '') {
  return h('button', { className: `icon-btn small ${extra}`.trim(), title, 'aria-label': title, onclick }, name === 'close' ? icon('close') : downloadIcon(name));
}

function downloadThumb(d, kind) {
  const url = kind === 'done' && downloadThumbs.get(d.id);
  if (url) return h('span', { className: 'download-thumb file' }, h('img', { src: url, alt: '', draggable: false }));
  if (kind === 'done' && !downloadThumbAsked.has(d.id)) {
    downloadThumbAsked.add(d.id);
    window.jape.downloadIcon(d.id).then((src) => {
      if (!src) return;
      downloadThumbs.set(d.id, src);
      const row = downloadRows.get(d.id);
      if (row) row.shape = ''; // rebuild it with the icon next time
      if (openPanelName === 'downloads') renderDownloads();
    });
  }
  const ext = (/\.([a-z0-9]{1,5})$/i.exec(d.filename) ?? [])[1];
  return h('span', { className: 'download-thumb' }, icon('file'), ext && h('b', {}, ext.toUpperCase()));
}

function buildDownloadRow(d) {
  const id = d.id;
  const kind = downloadKind(d);
  const opens = kind === 'done';
  const name = opens
    ? h('button', { className: 'download-name', title: `Open ${d.filename}`, onclick: () => downloadAct(id, 'open') }, d.filename)
    : h('span', { className: 'download-name', title: d.filename }, d.filename);
  const showsBar = kind === 'active' || kind === 'paused' || kind === 'waiting' || kind === 'stalled';
  const bar = showsBar ? h('i') : null;
  const meta = h('span', { className: 'download-meta-text' });
  const actions = [];
  if (kind === 'active') actions.push(downloadButton('pause', 'Pause', () => downloadAct(id, 'pause')));
  if ((kind === 'paused' || kind === 'stalled') && d.canResume) actions.push(downloadButton('play', 'Resume', () => downloadAct(id, 'resume')));
  if ((kind === 'paused' || kind === 'stalled') && !d.canResume && canRetry(d)) actions.push(downloadButton('retry', 'Retry', () => downloadAct(id, 'retry')));
  if (showsBar) actions.push(downloadButton('close', 'Cancel', () => downloadAct(id, 'cancel')));
  if ((kind === 'failed' || kind === 'cancelled' || kind === 'deleted') && canRetry(d)) actions.push(downloadButton('retry', 'Retry', () => downloadAct(id, 'retry')));
  if (kind === 'done') actions.push(downloadButton('finder', 'Show in Finder', () => downloadAct(id, 'show')));
  const more = [];
  if (canRetry(d)) more.push(downloadButton('link', 'Copy link', () => downloadAct(id, 'copy'), 'download-more'));
  if (!showsBar) more.push(downloadButton('unlist', 'Remove from list', () => downloadAct(id, 'remove'), 'download-more'));

  const li = h(
    'li',
    { className: `download ${kind}`, dataset: { id: String(id), state: kind }, draggable: opens, style: `--shown: ${actions.length}; --all: ${actions.length + more.length}` },
    downloadThumb(d, kind),
    h(
      'div',
      { className: 'download-main' },
      name,
      bar && h('span', { className: `download-bar${d.total ? '' : ' indeterminate'}` }, bar),
      h('span', { className: 'download-meta' }, d.private && h('span', { className: 'download-tag' }, 'Private'), meta),
      kind === 'waiting' &&
        h(
          'div',
          { className: 'download-decision' },
          h('span', {}, `This kind of file can run code on your Mac. Keep it only if you trust ${d.host || 'the site it came from'}.`),
          h(
            'span',
            { className: 'download-decision-buttons' },
            h('button', { className: 'secondary small-btn', onclick: () => decideDownload(id, 'keep') }, 'Keep'),
            h('button', { className: 'primary small-btn', onclick: () => decideDownload(id, 'discard') }, 'Discard'),
          ),
        ),
    ),
    h('span', { className: 'download-actions' }, ...more, ...actions),
  );
  if (opens) {
    // Drag the finished file out to Finder, Mail or another app.
    li.addEventListener('dragstart', (e) => {
      e.preventDefault();
      window.jape.dragDownload(id);
    });
  }
  return { li, name, bar, meta };
}

function downloadRow(d) {
  const shape = [downloadKind(d), d.canResume, !!d.total, !!d.private, downloadThumbs.has(d.id)].join('|');
  let row = downloadRows.get(d.id);
  if (!row || row.shape !== shape) {
    row = { ...buildDownloadRow(d), shape };
    downloadRows.set(d.id, row);
  }
  // Updated in place on every progress tick.
  row.name.textContent = d.filename;
  if (row.bar) row.bar.style.width = d.total ? `${Math.min(100, (d.received / d.total) * 100).toFixed(1)}%` : '';
  row.meta.textContent = downloadStatus(d).filter(Boolean).join(' · ');
  row.li.title = d.url && canRetry(d) ? d.url : '';
  return row.li;
}

const downloadHeads = new Map();
const downloadHead = (label) => {
  if (!downloadHeads.has(label)) downloadHeads.set(label, h('li', { className: 'download-head sub-head' }, label));
  return downloadHeads.get(label);
};

function renderDownloads() {
  const all = [...state.downloads.values()].sort((a, b) => b.id - a.id);
  const query = $('download-search').value.trim();
  const items = all.filter((d) => DOWNLOAD_FILTERS[downloadFilter](downloadKind(d)) && (!query || matches(query, d.filename, d.url, d.host)));
  for (const id of downloadRows.keys()) if (!state.downloads.has(id)) downloadRows.delete(id);
  $('clear-downloads-btn').disabled = !all.some((d) => !d.live && !d.awaitingDecision);
  for (const b of document.querySelectorAll('#download-filter button')) b.classList.toggle('selected', b.dataset.filter === downloadFilter);

  let nodes;
  if (!items.length) {
    const empty = !all.length ? 'Files you download will show up here.' : query ? 'No downloads match your search.' : 'Nothing here.';
    nodes = [emptyRow(empty)];
  } else {
    nodes = [];
    let label = null;
    for (const d of items) {
      const day = dayLabel(d.startedAt || Date.now());
      if (day !== label) nodes.push(downloadHead((label = day)));
      nodes.push(downloadRow(d));
    }
  }
  const current = ui.downloadList.children;
  const same = current.length === nodes.length && nodes.every((n, i) => current[i] === n);
  if (!same) ui.downloadList.replaceChildren(...nodes);
}

// Search, filter, Clear list, Open folder, and the saved list on startup (called once by app.js).
function setupDownloads() {
  $('download-search').addEventListener('input', debounce(renderDownloads, 100));
  for (const b of document.querySelectorAll('#download-filter button')) {
    b.addEventListener('click', () => {
      downloadFilter = b.dataset.filter;
      renderDownloads();
    });
  }
  $('clear-downloads-btn').addEventListener('click', clearDownloads);
  $('open-downloads-btn').addEventListener('click', () => window.jape.openDownloadsFolder());
  window.jape.onShowDownloads(() => openPanel('downloads'));
  refreshDownloads().catch(() => {});
}

// ---------- page notes ----------

let notesHost = '';

function loadNotes() {
  const tab = activeTab();
  notesHost = tab && !tab.showingStart ? hostOf(tab.url) : '';
  ui.notesHost.textContent = notesHost ? `Notes for ${notesHost}` : 'Open a website to write notes for it.';
  ui.notesText.disabled = !notesHost;
  ui.notesText.value = notesHost ? state.notes[notesHost]?.text ?? '' : '';
  const updated = state.notes[notesHost]?.updatedAt;
  ui.notesSaved.textContent = updated ? `Last edited ${dayLabel(updated).toLowerCase()} at ${timeLabel(updated)}` : '';
  renderNotesList();
}

function renderNotesList() {
  const others = Object.entries(state.notes)
    .filter(([host]) => host !== notesHost)
    .sort((a, b) => b[1].updatedAt - a[1].updatedAt);
  ui.notesList.replaceChildren(
    ...(others.length
      ? others.map(([host, note]) => linkRow({ url: `https://${host}`, title: host, favicon: faviconForHost(host) }, { meta: note.text.slice(0, 80) }))
      : [emptyRow('Notes you write on other sites will be listed here.')]),
  );
}

function saveNote() {
  if (!notesHost) return;
  const text = ui.notesText.value;
  if (text.trim()) state.notes[notesHost] = { text, updatedAt: Date.now() };
  else delete state.notes[notesHost];
  window.jape.setNote(notesHost, text);
  ui.notesSaved.textContent = 'Saved';
  updateToolbar();
}

// ---------- find in page ----------

function openFind() {
  const tab = activeTab();
  if (!tab?.ready || tab.showingStart) return toast('Open a page to search inside it');
  ui.findBar.hidden = false;
  ui.findInput.focus();
  ui.findInput.select();
  if (ui.findInput.value) runFind(true);
}

function runFind(newSearch, forward = true) {
  const tab = activeTab();
  if (!tab?.ready) return;
  const text = ui.findInput.value;
  if (!text) {
    tab.webview.stopFindInPage('clearSelection');
    ui.findCount.textContent = '';
    ui.findBar.classList.remove('no-match');
    return;
  }
  tab.webview.findInPage(text, { forward, findNext: newSearch });
  // Searching can pull focus into the page; keep typing in the find box.
  requestAnimationFrame(() => ui.findInput.focus());
}

function findStep(forward) {
  if (ui.findBar.hidden) openFind();
  else runFind(false, forward);
}

function showFindResult(result) {
  if (ui.findBar.hidden) return;
  ui.findCount.textContent = result.matches ? `${result.activeMatchOrdinal} of ${result.matches}` : 'No matches';
  ui.findBar.classList.toggle('no-match', !result.matches);
}

function closeFind() {
  if (ui.findBar.hidden) return;
  ui.findBar.hidden = true;
  ui.findCount.textContent = '';
  const tab = activeTab();
  if (tab?.ready) tab.webview.stopFindInPage('clearSelection');
}

// ---------- command bar (⌘K) ----------

let paletteItems = [];
let paletteIndex = 0;

function openPalette() {
  if (!ui.welcome.hidden) return;
  ui.palette.hidden = false;
  ui.paletteInput.value = '';
  renderPalette();
  ui.paletteInput.focus();
}

function closePalette() {
  ui.palette.hidden = true;
}

const shortcutActions = () => [
  { title: 'New Tab', hint: '⌘T', keywords: 'open', run: () => createTab() },
  { title: 'Close Tab', hint: '⌘W', run: () => state.activeId && closeTab(state.activeId) },
  { title: 'Reopen Closed Tab', hint: '⇧⌘T', keywords: 'undo restore', run: reopenClosedTab },
  { title: 'Tidy Tabs', hint: '⇧⌘K', keywords: 'close duplicates clean up', run: tidyTabs },
  { title: 'Sleep Other Tabs', keywords: 'free memory ram battery speed up', run: () => toast(`Put ${sleepIdleTabs({ all: true })} tabs to sleep`) },
  { title: activeTab()?.pinned ? 'Unpin Tab' : 'Pin Tab', run: () => togglePin() },
  { title: activeTab()?.muted ? 'Unmute Tab' : 'Mute Tab', keywords: 'sound audio', run: () => toggleMute() },
  { title: 'Duplicate Tab', run: () => duplicateTab() },
  { title: 'Bookmark This Page', hint: '⌘D', keywords: 'save star', run: toggleBookmark },
  { title: 'Copy Page Link', keywords: 'url share', run: copyPageLink },
  { title: 'Find in Page', hint: '⌘F', keywords: 'search text', run: openFind },
  { title: 'Page Notes', hint: '⌘E', keywords: 'write memo', run: () => openPanel('notes') },
  { title: 'History', hint: '⌘Y', run: () => openPanel('history') },
  { title: 'Bookmarks', hint: '⇧⌘B', run: () => openPanel('bookmarks') },
  { title: 'Downloads', hint: '⇧⌘J', keywords: 'files', run: () => openPanel('downloads') },
  { title: 'Settings', hint: '⌘,', keywords: 'preferences options', run: () => openPanel('settings') },
  { title: 'Toggle Dark Mode', hint: '⇧⌘D', keywords: 'theme light night', run: toggleTheme },
  { title: 'Toggle Sidebar', hint: '⌘S', keywords: 'hide show', run: toggleSidebar },
  { title: 'Focus Mode', hint: '⇧⌘F', keywords: 'distraction free zen full', run: toggleFocusMode },
  { title: 'Zoom In', hint: '⌘+', run: () => zoom(1) },
  { title: 'Zoom Out', hint: '⌘−', run: () => zoom(-1) },
  { title: 'Reset Zoom', hint: '⌘0', run: () => zoom(0) },
  { title: 'Clear Browsing History', keywords: 'delete privacy', run: clearHistory },
  { title: 'Sign Out', keywords: 'log out account', run: signOut },
  { title: 'Business', keywords: 'clients crm invoices projects tasks', run: () => openWorkspace('business') },
  { title: 'Projects', keywords: 'business tasks deadlines', run: () => openWorkspace('business', 'projects') },
  { title: 'Developer Workspace', keywords: 'api json regex base64 uuid timestamp tools', run: () => openWorkspace('developer') },
  { title: 'AI Assistant', keywords: 'summarize write email ai claude', run: () => openWorkspace('ai') },
  { title: 'Reader View', hint: '⌥⌘R', keywords: 'article read clean distraction', run: () => openTool('reader') },
  { title: 'Screenshot', hint: '⌥⌘S', keywords: 'capture image annotate', run: () => openTool('screenshot', { mode: 'visible' }) },
  { title: 'Full-Page Screenshot', hint: '⌥⇧⌘S', keywords: 'capture whole page image', run: () => openTool('screenshot', { mode: 'full' }) },
  { title: 'Web Panels', hint: '⌥⌘P', keywords: 'whatsapp slack calendar chatgpt side apps', run: () => openTool('panels') },
  { title: 'Picture in Picture', keywords: 'video pip float pop out', run: () => pictureInPicture() },
  { title: 'Send to Phone', keywords: 'qr code mobile share link', run: () => openTool('qr') },
  { title: 'Performance', keywords: 'memory cpu tabs sleep speed', run: () => openTool('performance') },
  { title: 'Focus Session', keywords: 'pomodoro timer block distractions deep work', run: () => openTool('focus') },
  { title: 'Split View', hint: '⌘\\', keywords: 'side by side two pages compare', run: toggleSplit },
  { title: 'New Private Tab', hint: '⇧⌘N', keywords: 'incognito private window', run: () => createTab({ private: true }) },
  { title: 'Manage Identities', keywords: 'profiles accounts work personal client', run: () => openPanel('settings') },
  ...spaceActions(),
  { title: 'Security Center', keywords: 'privacy permissions https phishing cookies safe browsing', run: () => openWorkspace('security') },
  { title: 'Passwords', keywords: 'logins autofill vault keychain', run: () => openWorkspace('passwords') },
  { title: 'Import from Chrome', keywords: 'bookmarks history passwords switch migrate', run: () => openWorkspace('passwords', 'import') },
];

// Spaces in the command bar: switch, create, edit, and send the current tab to another space.
function spaceActions() {
  const others = state.spaces.map((s, i) => ({ s, i })).filter(({ s }) => s.id !== state.currentSpace);
  const tab = activeTab();
  return [
    { title: 'New Space', keywords: 'spaces create work personal client group tabs', run: () => openSpaceEditor() },
    { title: 'Edit Space', keywords: `spaces rename colour color identity delete ${currentSpace().name}`, run: () => openSpaceEditor(currentSpace()) },
    ...others.map(({ s, i }) => ({ title: `Switch to Space: ${s.name}`, hint: i < 9 ? spaceKey(i + 1) : '', keywords: 'spaces go', run: () => switchSpace(s.id) })),
    ...(tab && !tab.showingStart ? others.map(({ s }) => ({ title: `Move Tab to Space: ${s.name}`, keywords: 'spaces send', run: () => moveTabToSpace(tab, s.id) })) : []),
  ];
}

function buildPaletteItems(query) {
  const q = query.trim();
  const items = [];
  const engine = SEARCH_ENGINES[state.settings.searchEngine] ?? SEARCH_ENGINES.google;

  if (q) {
    const value = calculate(q);
    if (value !== null) {
      const shown = value.toLocaleString(undefined, { maximumFractionDigits: 10 });
      items.push({ group: 'Calculator', title: `= ${shown}`, subtitle: 'Press Enter to copy the answer', iconName: 'calc', run: () => copyText(String(value), `Copied ${shown}`) });
    }
    const url = toUrl(q, state.settings.searchEngine);
    items.push(
      looksLikeUrl(q)
        ? { group: 'Go', title: `Open ${url}`, iconName: 'arrow', run: () => openFromPalette(url) }
        : { group: 'Go', title: `Search ${engine.name} for “${q}”`, iconName: 'search', run: () => openFromPalette(url) },
    );
  }

  const tabs = visualOrder().filter((t) => t.id !== state.activeId && (!q || matches(q, tabLabel(t), t.url ?? '')));
  for (const t of tabs.slice(0, q ? 5 : 6)) {
    const where = t.space !== state.currentSpace ? spaceById(t.space)?.name : ''; // tabs in other spaces say where they are
    const subtitle = [t.url ? hostOf(t.url) : '', where && `in ${where}`].filter(Boolean).join(' · ');
    items.push({ group: 'Switch to tab', title: tabLabel(t), subtitle, favicon: t.favicon, url: t.url, run: () => activateTab(t.id) });
  }

  const actions = shortcutActions().filter((a) => (q ? matches(q, a.title, a.keywords ?? '') : ['New Tab', 'Tidy Tabs', 'Focus Mode', 'Page Notes'].includes(a.title)));
  for (const a of actions.slice(0, q ? 6 : 4)) items.push({ group: 'Commands', iconName: 'bolt', ...a });

  if (q) {
    const shown = new Set(items.map((i) => i.url).filter(Boolean));
    for (const b of state.bookmarks.filter((b) => matches(q, b.title, b.url)).slice(0, 4)) {
      shown.add(b.url);
      items.push({ group: 'Bookmarks', title: b.title, subtitle: hostOf(b.url), favicon: b.favicon, url: b.url, run: () => openFromPalette(b.url) });
    }
    let n = 0;
    for (const item of state.history) {
      if (n >= 6) break;
      if (shown.has(item.url) || !matches(q, item.title, item.url)) continue;
      shown.add(item.url);
      n++;
      items.push({ group: 'History', title: item.title || item.url, subtitle: hostOf(item.url), favicon: item.favicon, url: item.url, run: () => openFromPalette(item.url) });
    }
  }
  return items;
}

// From the command bar, pages open in the current tab if it's empty, otherwise in a new one.
function openFromPalette(url) {
  const tab = activeTab();
  navigate(url, { newTab: !(tab?.showingStart) });
}

function renderPalette() {
  paletteItems = buildPaletteItems(ui.paletteInput.value);
  paletteIndex = 0;
  drawPalette();
}

function drawPalette() {
  const rows = [];
  let group = null;
  paletteItems.forEach((item, i) => {
    if (item.group !== group) {
      group = item.group;
      rows.push(h('li', { className: 'palette-group' }, group));
    }
    rows.push(
      h(
        'li',
        {
          className: `palette-item${i === paletteIndex ? ' selected' : ''}`,
          onmousemove: () => {
            if (paletteIndex !== i) {
              paletteIndex = i;
              drawPalette();
            }
          },
          onclick: () => runPaletteItem(i),
        },
        item.iconName ? icon(item.iconName, 'palette-icon') : siteIcon(item.favicon, item.title, item.url),
        h('span', { className: 'palette-text' }, h('span', { className: 'palette-title' }, item.title), item.subtitle && h('span', { className: 'palette-sub' }, item.subtitle)),
        item.hint && h('kbd', {}, item.hint),
      ),
    );
  });
  if (!paletteItems.length) rows.push(h('li', { className: 'palette-empty muted' }, 'Type to search tabs, bookmarks and history, or run a command.'));
  ui.paletteResults.replaceChildren(...rows);
  ui.paletteResults.querySelector('.selected')?.scrollIntoView({ block: 'nearest' });
}

function runPaletteItem(i) {
  const item = paletteItems[i];
  if (!item) return;
  closePalette();
  item.run();
}

function onPaletteKey(e) {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const step = e.key === 'ArrowDown' ? 1 : -1;
    paletteIndex = (paletteIndex + step + paletteItems.length) % Math.max(paletteItems.length, 1);
    drawPalette();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    runPaletteItem(paletteIndex);
  } else if (e.key === 'Escape') {
    closePalette();
  }
}

function copyText(text, message) {
  navigator.clipboard.writeText(text).then(() => toast(message));
}

function copyPageLink() {
  const tab = activeTab();
  if (tab && isWebUrl(tab.url) && !tab.showingStart) copyText(tab.url, 'Link copied');
}

// ---------- Site Time ticker ----------

const TICK_SECONDS = 5;

function tickSiteTime() {
  const tab = activeTab();
  const counting = tab && !tab.private && !tab.showingStart && isWebUrl(tab.url) && !document.hidden && document.hasFocus() && ui.welcome.hidden;
  if (!counting) return;
  window.jape.tickTime(hostOf(tab.url), TICK_SECONDS).then((today) => {
    state.siteTimeToday = today;
    if (document.body.classList.contains('on-start')) renderSiteTime();
  });
}

// ---------- appearance ----------

const systemDark = matchMedia('(prefers-color-scheme: dark)');

function applyTheme() {
  const setting = state.settings.theme;
  document.documentElement.dataset.theme = setting ?? (systemDark.matches ? 'dark' : 'light');
}

async function setSetting(patch) {
  state.settings = await window.jape.setSettings(patch);
  applyTheme();
  document.documentElement.dataset.accent = state.settings.accent;
  syncSettings();
  updateToolbar();
}

function toggleTheme() {
  setSetting({ theme: document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark' });
}

function setSidebarCollapsed(collapsed) {
  document.body.classList.toggle('sidebar-collapsed', collapsed);
  document.body.classList.remove('sidebar-peek');
  setSetting({ sidebarCollapsed: collapsed });
}

function toggleSidebar() {
  setSidebarCollapsed(!document.body.classList.contains('sidebar-collapsed'));
}

function toggleFocusMode() {
  const on = document.body.classList.toggle('focus-mode');
  if (on) toast('Focus mode: just you and the page. ⇧⌘F to exit.');
}

function syncSettings() {
  const s = state.settings;
  // The settings panel and the setup wizard share these controls.
  for (const b of document.querySelectorAll('.theme-choice button')) b.classList.toggle('selected', b.dataset.value === (s.theme ?? 'system'));
  for (const b of document.querySelectorAll('.accent-choice button')) b.classList.toggle('selected', b.dataset.value === s.accent);
  for (const b of document.querySelectorAll('#setup-engines button')) b.classList.toggle('selected', b.dataset.value === s.searchEngine);
  $('engine-choice').value = s.searchEngine;
  $('adblock-toggle').checked = $('setup-adblock').checked = s.adblock;
  $('sleep-toggle').checked = s.autoSleep;
  const mins = s.sleepAfterMinutes || 10;
  $('sleep-after').value = String(mins);
  $('sleep-after').disabled = !s.autoSleep;
  $('sleep-help').textContent = `Tabs unused for ${mins === 60 ? '1 hour' : `${mins} minutes`} rest to save memory and battery.`;
  $('restore-toggle').checked = $('setup-restore').checked = s.restoreTabs;
  renderIdentitySettings();
  renderDefaultBrowser();
  renderShortcuts(); // what's loaded already, so the list is never empty…
  loadSearchShortcuts()?.then(renderShortcuts); // …then anything new
}

// Default browser: macOS asks the user to confirm, so the status is re-checked when Jape regains focus.
async function renderDefaultBrowser() {
  const { isDefault, canSet } = await window.jape.defaultBrowserStatus();
  const text = $('default-browser-text');
  const btn = $('default-browser-btn');
  text.firstChild.textContent = isDefault ? 'Jape is your default browser' : 'Jape is not your default browser';
  text.querySelector('small').textContent = isDefault
    ? 'Links from other apps open here.'
    : canSet
      ? 'Make Jape open links from Mail, Slack and other apps.'
      : 'Available in the installed app (this is a development build).';
  btn.hidden = isDefault || !canSet;
}

async function makeDefaultBrowser() {
  await window.jape.makeDefaultBrowser();
  toast('Confirm in the macOS dialog to finish');
  setTimeout(renderDefaultBrowser, 1500);
}

// ---------- workspaces (Business, Developer, AI…) ----------

// The workspaces are React screens built from src/renderer into gen/workspaces.js, which registers
// window.japeWorkspaces. They cover the page area until you go back to a tab.
const WORKSPACE_TITLES = { business: 'Business', developer: 'Developer', ai: 'AI Assistant', passwords: 'Passwords', security: 'Security' };
let currentWorkspace = null;
let currentSection = null;

function openWorkspace(name, section = null) {
  if (!window.japeWorkspaces) {
    toast("This section didn't load. Try restarting Jape.");
    return;
  }
  closePanels();
  currentWorkspace = name;
  currentSection = section;
  document.body.classList.add('in-workspace');
  window.japeWorkspaces.show(name, section);
  syncNav();
  document.title = `${WORKSPACE_TITLES[name] ?? name} – ${APP_NAME}`;
}

function closeWorkspace() {
  if (!currentWorkspace) return;
  currentWorkspace = null;
  currentSection = null;
  document.body.classList.remove('in-workspace');
  window.japeWorkspaces?.hide();
  syncNav();
  updateToolbar();
}

function syncNav() {
  for (const b of document.querySelectorAll('.nav-chip[data-workspace]')) b.classList.toggle('selected', b.dataset.workspace === currentWorkspace);
  for (const b of document.querySelectorAll('.nav-item')) {
    const on =
      b.dataset.nav === 'home'
        ? !currentWorkspace && !!activeTab()?.showingStart
        : b.dataset.workspace === currentWorkspace && (b.dataset.section === 'projects') === (currentSection === 'projects');
    b.classList.toggle('selected', on);
  }
}

// What the React workspaces may ask of the browser. Reading a page only happens when the user
// picks that tab in the AI assistant.
window.japeBrowser = {
  activeTab() {
    const t = activeTab();
    return t && isWebUrl(t.url) && !t.showingStart
      ? { id: t.id, title: tabLabel(t), url: t.url, private: !!t.private, wcId: t.ready ? t.wcId : null, partition: partitionFor(t), blocked: t.blocked }
      : null;
  },
  async getActivePageHtml() {
    const t = activeTab();
    if (!t?.ready || t.showingStart || !isWebUrl(t.url)) throw new Error('Open a web page first.');
    return t.webview.executeJavaScript('({ url: location.href, title: document.title, html: document.documentElement.outerHTML.slice(0, 5000000) })');
  },
  async captureActivePage() {
    const t = activeTab();
    if (!t?.ready || t.showingStart || !isWebUrl(t.url)) throw new Error('Open a web page first.');
    const image = await t.webview.capturePage();
    const { width, height } = image.getSize();
    return { dataUrl: image.toDataURL(), width, height, url: t.url, title: tabLabel(t) };
  },
  openTabs: () =>
    visualOrder()
      .filter((t) => isWebUrl(t.url))
      .map((t) => ({ id: t.id, title: tabLabel(t), url: t.url, awake: !!t.ready, private: !!t.private, wcId: t.ready ? t.wcId : null, active: t.id === state.activeId, audible: !!t.audible, lastActive: t.lastActive, space: t.space })),
  /** Puts a tab to sleep (frees its memory; it reloads when you open it). Not the active tab. */
  sleepTab(id) {
    const t = getTab(id);
    if (t) sleepTab(t);
  },
  /** Sleeps every tab except the active one and ones playing sound; returns how many. */
  sleepInactiveTabs: () => sleepIdleTabs({ all: true }),
  activateTab: (id) => getTab(id) && (closeWorkspace(), activateTab(id)),
  async readTab(id) {
    const t = getTab(id);
    if (!t?.ready) throw new Error('That tab is asleep. Switch to it once so it loads, then try again.');
    return t.webview.executeJavaScript('({ title: document.title, url: location.href, text: document.body ? document.body.innerText.slice(0, 120000) : "" })');
  },
  openUrl(url, { newTab = true } = {}) {
    closeWorkspace();
    navigate(url, { newTab });
  },
  /** Opens several pages as tabs (e.g. a project's links) and shows the first one. */
  openUrls(urls) {
    const list = urls.filter(isWebUrl).slice(0, 30);
    if (!list.length) return 0;
    closeWorkspace();
    // Tabs open at the top of the list, so add them in reverse to keep the project's order.
    const tabs = [...list].reverse().map((url) => createTab({ url, background: true, sleep: true }));
    activateTab(tabs[tabs.length - 1].id);
    return list.length;
  },
  toast: (message) => toast(String(message)),
  settings: () => ({ ...state.settings }),
  async setSetting(patch) {
    await setSetting(patch);
    return { ...state.settings };
  },
  /** Re-reads bookmarks and history (e.g. after importing from Chrome). */
  async reloadData() {
    const data = await window.jape.getStore();
    Object.assign(state, { bookmarks: data.bookmarks, history: data.history, notes: data.notes });
    renderStart();
    updateToolbar();
  },
  setSection(section) {
    currentSection = section;
    syncNav();
  },
};

// ---------- tools menu (Reader, Screenshot, Peek, Web panels, Focus…) ----------

// The tools themselves are React overlays (src/renderer/tools); this opens them.
function openTool(name, args) {
  if (!window.japeTools) return toast("This tool didn't load. Try restarting Jape.");
  closeToolsMenu();
  window.japeTools.open(name, args);
}

function closeToolsMenu() {
  $('tools-menu').hidden = true;
  $('tools-btn').classList.remove('selected');
}

function toggleToolsMenu() {
  const menu = $('tools-menu');
  if (!menu.hidden) return closeToolsMenu();
  const onPage = !!window.japeBrowser.activeTab();
  const item = (label, iconName, hint, run, enabled = true) =>
    h(
      'button',
      { className: 'identity-item', role: 'menuitem', disabled: !enabled, onclick: () => (closeToolsMenu(), run()) },
      icon(iconName),
      h('span', { className: 'ellipsis' }, label),
      hint && h('kbd', {}, hint),
    );
  menu.replaceChildren(
    h('div', { className: 'identity-menu-head' }, 'This page'),
    item('Reader view', 'reader', '⌥⌘R', () => openTool('reader'), onPage),
    item('Screenshot', 'camera', '⌥⌘S', () => openTool('screenshot', { mode: 'visible' }), onPage),
    item('Full-page screenshot', 'fullpage', '⌥⇧⌘S', () => openTool('screenshot', { mode: 'full' }), onPage),
    item('Page notes', 'note', '⌘E', () => togglePanel('notes'), onPage),
    item('Picture in picture', 'pip', '', pictureInPicture, onPage),
    item('Send to phone', 'phone', '', () => openTool('qr'), onPage),
    h('hr'),
    h('div', { className: 'identity-menu-head' }, 'Work'),
    item('Web panels', 'panels', '⌥⌘P', () => openTool('panels')),
    item('Focus session', 'target', '', () => openTool('focus')),
    item('Split view', 'split', '⌘\\', toggleSplit),
    item('Focus mode', 'focus', '⇧⌘F', toggleFocusMode),
    item('Performance', 'gauge', '', () => openTool('performance')),
    h('div', { className: 'tools-tip muted small' }, icon('peek'), 'Shift-click any link to Peek at it'),
  );
  menu.hidden = false;
  $('tools-btn').classList.add('selected');
}

// ---------- picture in picture ----------

// Pops the page's main video (the one playing, else the largest) into a floating window; running it
// again brings it back. Needs a user gesture, which executeJavaScript(…, true) provides.
async function pictureInPicture() {
  const tab = activeTab();
  if (!tab?.ready || tab.showingStart) return;
  const result = await tab.webview
    .executeJavaScript(
      `(async () => {
        if (document.pictureInPictureElement) { await document.exitPictureInPicture(); return 'exited'; }
        const videos = [...document.querySelectorAll('video')].filter((v) => v.readyState > 0 && v.offsetWidth * v.offsetHeight > 0);
        videos.sort((a, b) => (a.paused - b.paused) || (b.offsetWidth * b.offsetHeight - a.offsetWidth * a.offsetHeight));
        const v = videos[0];
        if (!v) return 'none';
        if (v.disablePictureInPicture) return 'disabled';
        await v.requestPictureInPicture();
        return 'ok';
      })()`,
      true,
    )
    .catch(() => 'error');
  if (result === 'none') toast('No video on this page to pop out');
  else if (result === 'disabled') toast("This site doesn't allow picture in picture");
  else if (result === 'error') toast("Couldn't start picture in picture");
}

// ---------- search shortcuts (Settings → Search) ----------

function renderShortcuts() {
  const list = $('shortcut-list');
  if (!list) return;
  const row = (s, custom) =>
    h(
      'li',
      { title: s.url },
      h('kbd', {}, s.key),
      h('span', { className: 'ellipsis' }, s.name),
      custom ? h('button', { className: 'icon-btn small', title: 'Remove shortcut', onclick: () => removeShortcut(s.key) }, icon('close')) : h('span', { className: 'muted small' }, 'Built-in'),
    );
  const builtinKeys = new Set(customShortcuts.map((s) => s.key));
  list.replaceChildren(...customShortcuts.map((s) => row(s, true)), ...BUILTIN_SHORTCUTS.filter((s) => !builtinKeys.has(s.key)).map((s) => row(s, false)));
}

async function addShortcut(e) {
  e.preventDefault();
  const res = await window.japeApi.invoke('search:save', { key: $('shortcut-key').value, name: $('shortcut-name').value, url: $('shortcut-url').value });
  if (res?.error) return toast(res.error);
  customShortcuts = res;
  for (const id of ['shortcut-key', 'shortcut-name', 'shortcut-url']) $(id).value = '';
  renderShortcuts();
  toast('Shortcut added');
}

async function removeShortcut(key) {
  customShortcuts = await window.japeApi.invoke('search:remove', key);
  renderShortcuts();
}

// ---------- identities ----------

function rememberedIdentity() {
  try {
    const id = localStorage.getItem('jape.identity');
    return state.identities.some((i) => i.id === id) ? id : 'default';
  } catch {
    return 'default';
  }
}

function setCurrentIdentity(id) {
  state.currentIdentity = identityById(id).id;
  try {
    localStorage.setItem('jape.identity', state.currentIdentity);
  } catch {
    // Only a convenience; the default identity is fine.
  }
  renderIdentityButton();
}

// Shows what new tabs open as: the current space's linked identity, or the one picked here.
function renderIdentityButton() {
  const linked = linkedIdentity();
  const identity = identityById(linked ?? state.currentIdentity);
  const btn = $('identity-btn');
  $('identity-name').textContent = identity.name;
  btn.style.setProperty('--dot', IDENTITY_COLORS[identity.color]);
  btn.classList.toggle('linked', !!linked);
  btn.title = linked ? `New tabs in ${currentSpace().name} open as ${identity.name} (linked to this space)` : 'Identity for new tabs';
}

function closeIdentityMenu() {
  $('identity-menu').hidden = true;
}

function toggleIdentityMenu() {
  const menu = $('identity-menu');
  if (!menu.hidden) return closeIdentityMenu();
  const item = (label, { dot, hint, checked, iconName, onclick }) =>
    h(
      'button',
      { className: 'identity-item', role: 'menuitem', onclick: () => (closeIdentityMenu(), onclick()) },
      dot ? h('span', { className: 'identity-dot', style: `--dot:${dot}` }) : icon(iconName ?? (label === 'New private tab' ? 'private' : 'plus')),
      h('span', { className: 'ellipsis' }, label),
      checked ? icon('check', 'identity-check') : hint && h('kbd', {}, hint),
    );
  // In a space linked to an identity, new tabs always use that identity; picking another one here
  // opens a single tab as it, without changing the link.
  const linked = linkedIdentity();
  menu.replaceChildren(
    h('div', { className: 'identity-menu-head' }, linked ? `New tabs in ${currentSpace().name}` : 'Open new tabs as'),
    ...state.identities.map((i) =>
      item(i.name, {
        dot: IDENTITY_COLORS[i.color],
        checked: i.id === (linked ?? state.currentIdentity),
        onclick: () => {
          if (linked) return createTab({ identity: i.id });
          setCurrentIdentity(i.id);
          createTab(); // a fresh tab in the chosen identity, so the switch is visible right away
        },
      }),
    ),
    h('hr'),
    ...(linked ? [item('Change space link…', { iconName: 'tab', onclick: () => openSpaceEditor(currentSpace()) })] : []),
    item('New private tab', { hint: '⇧⌘N', onclick: () => createTab({ private: true }) }),
    item('Manage identities…', { onclick: () => openPanel('settings') }),
  );
  menu.hidden = false;
}

function renderIdentitySettings() {
  const list = $('identity-list');
  if (!list) return;
  list.replaceChildren(
    ...state.identities.map((identity) =>
      h(
        'li',
        {},
        h('button', {
          className: 'identity-color',
          title: 'Change colour',
          style: `--dot:${IDENTITY_COLORS[identity.color]}`,
          onclick: () => {
            const colors = Object.keys(IDENTITY_COLORS);
            saveIdentity({ ...identity, color: colors[(colors.indexOf(identity.color) + 1) % colors.length] });
          },
        }),
        h('input', {
          className: 'field',
          value: identity.name,
          maxLength: 40,
          spellcheck: false,
          'aria-label': 'Identity name',
          onchange: (e) => saveIdentity({ ...identity, name: e.target.value }),
          onkeydown: (e) => e.key === 'Enter' && e.target.blur(),
        }),
        identity.id === 'default'
          ? h('span', { className: 'muted small identity-default' }, 'Default')
          : h('button', { className: 'icon-btn small', title: 'Delete identity', onclick: () => deleteIdentity(identity) }, icon('close')),
      ),
    ),
  );
}

async function saveIdentity(identity) {
  const res = await window.jape.saveIdentity(identity);
  if (res.error) {
    toast(res.error);
    renderIdentitySettings();
    return null;
  }
  state.identities = res;
  renderIdentityButton();
  renderIdentitySettings();
  renderSpaces(); // space tooltips name their linked identity
  renderTabs();
  updateToolbar();
  return res;
}

async function addIdentity() {
  const used = new Set(state.identities.map((i) => i.color));
  const color = Object.keys(IDENTITY_COLORS).find((c) => c !== 'gray' && !used.has(c)) ?? 'blue';
  if (await saveIdentity({ id: randomId(), name: `Identity ${state.identities.length + 1}`, color })) {
    const inputs = $('identity-list').querySelectorAll('input');
    inputs[inputs.length - 1]?.select();
  }
}

async function deleteIdentity(identity) {
  const open = state.tabs.filter((t) => t.identity === identity.id && !t.private);
  const tabsNote = open.length ? ` Its ${open.length} open tab${open.length === 1 ? '' : 's'} will close.` : '';
  if (!confirm(`Delete "${identity.name}"? Its logins, cookies and site data will be erased.${tabsNote}`)) return;
  for (const t of open) closeTab(t.id);
  state.identities = await window.jape.deleteIdentity(identity.id);
  if (state.currentIdentity === identity.id) setCurrentIdentity('default');
  // Spaces linked to it go back to using the identity picker.
  if (state.spaces.some((s) => s.identity === identity.id)) await persistSpaces(state.spaces.map((s) => (s.identity === identity.id ? { ...s, identity: null } : s)));
  renderIdentityButton();
  renderIdentitySettings();
  toast(`Deleted ${identity.name}`);
}

// ---------- setup + sign-in ----------

const SETUP_STEPS = ['welcome', 'account', 'look', 'prefs', 'done'];
let setupStep = 0;

// First run starts at the welcome step; after signing out, setup picks up at the account step.
function showWelcome({ from = 'welcome' } = {}) {
  document.body.classList.add('signed-out');
  ui.welcome.hidden = false;
  ui.welcomeEmail.value = '';
  ui.welcomeError.textContent = '';
  ui.googleError.textContent = '';
  goToSetupStep(SETUP_STEPS.indexOf(from));
}

function goToSetupStep(index) {
  setupStep = Math.max(0, Math.min(index, SETUP_STEPS.length - 1));
  const name = SETUP_STEPS[setupStep];
  for (const section of ui.welcome.querySelectorAll('.setup-step')) section.hidden = section.dataset.step !== name;
  ui.setupDots.replaceChildren(...SETUP_STEPS.map((_, i) => h('li', { className: i === setupStep ? 'on' : i < setupStep ? 'past' : '' })));
  if (name === 'account') findGoogleAccount();
  if (name === 'done') renderSetupDone();
  // Focus the step's main button so Enter moves forward.
  requestAnimationFrame(() => ui.welcome.querySelector(`[data-step="${name}"] :is(.google-btn, .primary)`)?.focus());
}

function setupNav(action) {
  if (action === 'next') goToSetupStep(setupStep + 1);
  else if (action === 'back') goToSetupStep(setupStep - 1);
  else if (action === 'finish') finishSetup();
}

// If this browser is already signed in to Google, offer "Continue as …" instead of a new sign-in.
async function findGoogleAccount() {
  ui.googleFound.hidden = true;
  const account = await window.jape.currentGoogleAccount();
  if (!account || SETUP_STEPS[setupStep] !== 'account') return;
  paintAvatar($('google-found-avatar'), account);
  $('google-found-name').textContent = account.name || account.email;
  $('google-found-email').textContent = account.email;
  ui.googleFound.hidden = false;
  ui.googleBtnText.textContent = 'Use a different Google account';
}

async function useFoundGoogleAccount() {
  const result = await window.jape.useCurrentGoogleAccount();
  if (result.profile) onSignedIn(result.profile);
  else signInWithGoogle(); // the session expired since we looked: do a normal sign-in
}

async function signInWithGoogle() {
  const inSetup = !ui.welcome.hidden;
  ui.googleError.textContent = '';
  ui.googleBtn.disabled = ui.linkGoogleBtn.disabled = true;
  const label = ui.googleBtnText.textContent;
  ui.googleBtnText.textContent = 'Finish signing in in the Google window…';
  const result = await window.jape.signInWithGoogle();
  ui.googleBtn.disabled = ui.linkGoogleBtn.disabled = false;
  ui.googleBtnText.textContent = label;
  if (result.error) {
    if (inSetup) ui.googleError.textContent = result.error;
    else toast(result.error);
  } else if (result.profile) {
    if (inSetup) onSignedIn(result.profile);
    else {
      setProfile(result.profile);
      renderStart();
      toast(`Linked to Google as ${result.profile.email}`);
    }
  }
}

async function submitWelcome(e) {
  e.preventDefault();
  const result = await window.jape.signIn(ui.welcomeEmail.value);
  if (result.error) {
    ui.welcomeError.textContent = result.error;
    ui.welcomeEmail.focus();
    return;
  }
  onSignedIn(result.profile);
}

function onSignedIn(profile) {
  setProfile(profile);
  goToSetupStep(SETUP_STEPS.indexOf('look'));
}

function renderSetupDone() {
  const p = state.profile;
  const s = state.settings;
  const name = displayName(p);
  paintAvatar($('done-avatar'), p);
  $('done-title').textContent = name ? `You're all set, ${name}` : "You're all set";
  $('done-summary').replaceChildren(
    ...[
      p?.provider === 'google' ? `Signed in to Google as ${p.email}` : p ? `Signed in as ${p.email}` : null,
      `Searching with ${SEARCH_ENGINES[s.searchEngine]?.name ?? 'Google'}`,
      s.adblock ? 'Ads & trackers blocked' : 'Ad blocking off',
      s.restoreTabs ? 'Tabs reopen when you come back' : null,
    ]
      .filter(Boolean)
      .map((text) => h('li', {}, text)),
  );
}

function finishSetup() {
  document.body.classList.remove('signed-out');
  ui.welcome.classList.add('leaving');
  setTimeout(() => {
    ui.welcome.hidden = true;
    ui.welcome.classList.remove('leaving');
    renderStart();
  }, 350);
}

// A Google photo when there is one, otherwise the first letter of the name or email.
function paintAvatar(node, profile) {
  const letter = (profile?.name || profile?.email || '').charAt(0).toUpperCase();
  node.textContent = letter;
  if (profile?.picture) {
    const img = h('img', { src: profile.picture, alt: '', referrerPolicy: 'no-referrer', draggable: false });
    img.addEventListener('error', () => (node.textContent = letter));
    node.replaceChildren(img);
  }
}

function setProfile(profile) {
  state.profile = profile;
  state.email = profile?.email ?? null;
  paintAvatar(ui.profileBtn, profile);
  paintAvatar(ui.settingsAvatar, profile);
  ui.profileBtn.title = profile ? `${profile.name ? `${profile.name}\n` : ''}${profile.email}\nAccount settings` : 'Account';
  ui.settingsName.textContent = profile ? profile.name || displayName(profile) || 'Your account' : '';
  ui.settingsEmail.textContent = profile ? `${profile.email}${profile.provider === 'google' ? ' · Google' : ''}` : '';
  ui.linkGoogleBtn.hidden = !profile || profile.provider === 'google';
}

async function signOut() {
  closePanels();
  await window.jape.signOut();
  setProfile(null);
  showWelcome({ from: 'account' });
}
