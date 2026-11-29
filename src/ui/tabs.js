'use strict';

// Tabs: each tab owns at most one <webview>. A tab with a URL but no webview is "sleeping": it
// costs no memory and wakes up (reloads) when you switch to it.

const el = {
  sidebar: $('sidebar'),
  pinned: $('pinned'),
  tabList: $('tab-list'),
  content: $('content'),
  address: $('address'),
  addressForm: $('address-form'),
  back: $('back-btn'),
  forward: $('forward-btn'),
  reload: $('reload-btn'),
  star: $('star-btn'),
  zoomBtn: $('zoom-btn'),
  shieldBtn: $('shield-btn'),
  shieldCount: $('shield-count'),
  notesBtn: $('notes-btn'),
  errorPage: $('error-page'),
  errorDetail: $('error-detail'),
  identityChip: $('identity-chip'),
  errorTitle: $('error-title'),
  splitBtn: $('split-btn'),
  spaceBar: $('space-bar'),
  spaceMenu: $('space-menu'),
  newSpaceBtn: $('new-space-btn'),
};

const state = {
  tabs: [],
  activeId: null,
  closed: [], // recently closed tabs, for ⇧⌘T
  settings: {},
  email: null,
  profile: null,
  bookmarks: [],
  history: [],
  notes: {},
  siteTimeToday: {},
  downloads: new Map(),
  identities: [{ id: 'default', name: 'Personal', color: 'gray' }],
  currentIdentity: 'default', // new tabs open in this identity
  privateId: null, // the in-memory session shared by private tabs, until the last one closes
  split: null, // { a, b }: tab ids shown side by side (a on the left)
  spaces: [{ id: 'default', name: 'Personal', color: 'gray', identity: null }], // in sidebar order
  currentSpace: 'default', // the sidebar shows this space's tabs; the active tab is always in it
  spaceActive: {}, // space id -> the tab last used there, so switching back returns to it
};

// ---------- identities + private tabs ----------

// Each identity browses in its own Chromium session, so logins and cookies never mix. A tab's
// identity is fixed when it's created (a webview can't change session once it has loaded).
const IDENTITY_COLORS = { gray: '#94a3b8', blue: '#3b82f6', green: '#22c55e', orange: '#f97316', purple: '#a855f7', pink: '#ec4899', teal: '#14b8a6' };
const identityById = (id) => state.identities.find((i) => i.id === id) ?? state.identities[0];
const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');

function partitionFor(tab) {
  if (tab.private) return `jape-private-${state.privateId}`;
  return tab.identity && tab.identity !== 'default' ? `persist:jape-id-${tab.identity}` : 'persist:jape';
}

// ---------- spaces ----------

// Spaces ("Work", "Personal", "Client A"…) are separate sets of tabs. Every tab belongs to exactly one
// space; the sidebar shows only the current space's tabs, while the others keep running in the
// background (and go to sleep as usual). A space can be linked to an identity: new tabs opened in it
// then browse as that identity.
const MAX_SPACES = 12;
const spaceById = (id) => state.spaces.find((s) => s.id === id);
const currentSpace = () => spaceById(state.currentSpace) ?? state.spaces[0];
const spaceTabs = (spaceId = state.currentSpace) => visualOrder().filter((t) => t.space === spaceId);
const spaceKey = (n) => (document.body.classList.contains('mac') ? `⌃${n}` : `Alt+Shift+${n}`);

/** The identity a space is linked to, if it still exists. */
function linkedIdentity(spaceId = state.currentSpace) {
  const id = spaceById(spaceId)?.identity;
  return id && state.identities.some((i) => i.id === id) ? id : null;
}
const identityForNewTab = (spaceId = state.currentSpace) => linkedIdentity(spaceId) ?? state.currentIdentity;

const sleepAfterMs = () => (state.settings.sleepAfterMinutes || 10) * 60 * 1000;
const ZOOM_STEPS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];

let tabSeq = 0;
let dragId = null;

const getTab = (id) => state.tabs.find((t) => t.id === id);
const activeTab = () => getTab(state.activeId);
// Internal pages (blank, error, and the Focus session's block page, a data: URL) never become a tab's
// address, history entry or saved tab; the tab keeps the last real page.
const isRealPage = (url) => !!url && url !== 'about:blank' && !url.startsWith('chrome-error:') && !url.startsWith('data:');
const tabLabel = (tab) => tab.title || (tab.url ? hostOf(tab.url) || tab.url : 'New Tab');
const pinnedCount = () => state.tabs.filter((t) => t.pinned).length;

// ---------- lifecycle ----------

// position: 'top' (Arc-style: new tabs appear at the top of the list), 'afterActive' (links
// opened from a page), or a number (exact index).
// New tabs join the current space (or `space`) and use its linked identity unless one is given.
function createTab({ url = null, title = '', favicon = null, pinned = false, background = false, position = 'top', sleep = false, space = state.currentSpace, identity = identityForNewTab(space), private: isPrivate = false } = {}) {
  if (isPrivate && !state.privateId) state.privateId = randomId();
  const tab = {
    id: ++tabSeq,
    identity: isPrivate ? 'default' : identityById(identity).id,
    private: isPrivate,
    space: spaceById(space) ? space : currentSpace().id,
    url,
    title,
    favicon,
    pinned,
    webview: null,
    wcId: null,
    ready: false,
    loading: false,
    audible: false,
    muted: false,
    zoom: 1,
    error: null,
    blocked: 0,
    showingStart: !url,
    lastActive: Date.now(),
  };

  let index;
  if (typeof position === 'number') index = position;
  else if (position === 'afterActive' && activeTab()) index = state.tabs.indexOf(activeTab()) + 1;
  else index = pinnedCount(); // end of the pinned grid, or top of the tab list
  state.tabs.splice(Math.min(Math.max(index, 0), state.tabs.length), 0, tab);
  normalizeOrder();

  if (url && !sleep) createWebview(tab, url);
  if (!background) activateTab(tab.id);
  else renderTabs();
  saveSessionSoon();
  return tab;
}

// Plain-language error pages. Certificate problems are never bypassable: a site with an invalid
// certificate may be an impostor, and Jape doesn't offer a "proceed anyway".
function describeLoadError(error) {
  const code = String(error.description || '');
  const host = hostOf(error.url) || error.url;
  if (/^ERR_CERT_|ERR_SSL_|ERR_BAD_SSL/.test(code)) {
    return {
      title: 'Your connection isn\'t private',
      detail: `${host} has a security certificate that couldn't be trusted (${code}). Someone could be trying to impersonate the site or read what you send, so Jape stopped loading it.`,
    };
  }
  if (/NAME_NOT_RESOLVED|ADDRESS_UNREACHABLE/.test(code)) return { title: 'This site can\'t be found', detail: `Check the address ${host}, or your internet connection. (${code})` };
  if (/INTERNET_DISCONNECTED|NETWORK_CHANGED/.test(code)) return { title: 'You\'re offline', detail: `Connect to the internet and try again. (${code})` };
  if (/CONNECTION_REFUSED|CONNECTION_RESET|CONNECTION_CLOSED|TIMED_OUT/.test(code)) return { title: 'This site isn\'t responding', detail: `${host} didn't answer. It may be down, or blocked on this network. (${code})` };
  if (error.description === 'This page crashed') return { title: 'This page crashed', detail: `${host} stopped working. Reloading usually fixes it.` };
  return { title: 'This page couldn\'t be loaded', detail: `${code || 'Unknown error'} — ${error.url}` };
}

// ---------- split view ----------

const inSplit = (id) => !!state.split && (state.split.a === id || state.split.b === id);

// Shows the active tab's page, or both pages when in split view.
function layoutPanes() {
  const split = state.split;
  document.body.classList.toggle('split', !!split);
  for (const t of state.tabs) {
    const wv = t.webview;
    if (!wv) continue;
    wv.classList.toggle('active', t.id === state.activeId || inSplit(t.id));
    wv.classList.toggle('split-left', split?.a === t.id);
    wv.classList.toggle('split-right', split?.b === t.id);
  }
  el.splitBtn.classList.toggle('selected', !!split);
  if (split) document.body.dataset.splitFocus = split.a === state.activeId ? 'left' : 'right';
}

/** Shows `left` and `right` side by side; `left` stays the active tab. */
function enterSplit(left, right) {
  if (!left || !right || left === right) return;
  if (!isWebUrl(left.url) || !isWebUrl(right.url) || left.showingStart || right.showingStart) {
    toast('Split view needs two open web pages');
    return;
  }
  closeWorkspace();
  state.split = { a: left.id, b: right.id };
  for (const t of [left, right]) if (!t.webview) createWebview(t, t.url);
  activateTab(left.id);
  renderTabs();
}

function exitSplit() {
  if (!state.split) return;
  state.split = null;
  layoutPanes();
  renderTabs();
}

// ⌘\: split the current tab with the one you used before it (or leave split view).
function toggleSplit() {
  if (state.split) return exitSplit();
  const tab = activeTab();
  const partner = spaceTabs()
    .filter((t) => t !== tab && isWebUrl(t.url) && !t.showingStart)
    .sort((x, y) => y.lastActive - x.lastActive)[0];
  if (!tab || tab.showingStart || !partner) {
    toast('Open two web pages, then press ⌘\\ to see them side by side');
    return;
  }
  enterSplit(tab, partner);
}

function createWebview(tab, url) {
  const wv = document.createElement('webview');
  wv.className = 'page';
  wv.setAttribute('partition', partitionFor(tab));
  wv.setAttribute('allowpopups', '');
  wv.setAttribute('src', url);
  tab.webview = wv;
  tab.ready = false;
  bindWebview(tab, wv);
  wv.classList.toggle('active', tab.id === state.activeId || inSplit(tab.id));
  wv.classList.toggle('split-left', state.split?.a === tab.id);
  wv.classList.toggle('split-right', state.split?.b === tab.id);
  el.content.prepend(wv); // behind the start page, panels and overlays
}

function bindWebview(tab, wv) {
  const isActive = () => tab.id === state.activeId;
  const refresh = () => {
    renderTabs();
    if (isActive()) updateToolbar();
  };

  wv.addEventListener('focus', () => {
    if (inSplit(tab.id) && tab.id !== state.activeId) activateTab(tab.id);
  });
  wv.addEventListener('dom-ready', () => {
    tab.ready = true;
    tab.wcId = wv.getWebContentsId();
    if (tab.zoom !== 1) wv.setZoomFactor(tab.zoom);
    if (tab.muted) wv.setAudioMuted(true);
    if (isActive()) updateToolbar();
  });
  wv.addEventListener('did-start-loading', () => {
    tab.loading = true;
    refresh();
  });
  wv.addEventListener('did-stop-loading', () => {
    tab.loading = false;
    refresh();
  });
  wv.addEventListener('did-start-navigation', (e) => {
    if (e.isMainFrame && !e.isInPlace) {
      tab.error = null;
      tab.blocked = 0;
      if (isActive()) updateToolbar();
    }
  });
  wv.addEventListener('did-navigate', (e) => {
    if (!isRealPage(e.url)) return;
    // The title and icon still belong to the previous page until the new ones arrive.
    tab.title = '';
    if (hostOf(e.url) !== hostOf(tab.url)) tab.favicon = null;
    onTabUrl(tab, e.url);
  });
  wv.addEventListener('did-navigate-in-page', (e) => {
    if (e.isMainFrame && isRealPage(e.url)) onTabUrl(tab, e.url);
  });
  wv.addEventListener('did-fail-load', (e) => {
    // -3 is ERR_ABORTED: the load was stopped or replaced, not a real failure.
    if (!e.isMainFrame || e.errorCode === -3) return;
    tab.error = { url: e.validatedURL, description: e.errorDescription };
    refresh();
  });
  wv.addEventListener('render-process-gone', () => {
    tab.loading = false;
    tab.error = { url: tab.url, description: 'This page crashed' };
    refresh();
  });
  wv.addEventListener('page-title-updated', (e) => {
    if (!isRealPage(wv.getURL())) return; // e.g. the focus block page: keep the real page's title
    tab.title = e.title;
    recordVisit(tab);
    refresh();
  });
  wv.addEventListener('page-favicon-updated', (e) => {
    if (!isRealPage(wv.getURL())) return;
    tab.favicon = e.favicons[0] ?? tab.favicon;
    recordVisit(tab);
    refresh();
  });
  wv.addEventListener('media-started-playing', () => {
    tab.audible = true;
    refresh();
  });
  wv.addEventListener('media-paused', () => {
    tab.audible = false;
    refresh();
  });
  wv.addEventListener('found-in-page', (e) => {
    if (isActive()) showFindResult(e.result);
  });
  wv.addEventListener('update-target-url', (e) => {
    if (isActive()) showStatusUrl(e.url);
  });
  wv.addEventListener('enter-html-full-screen', () => document.body.classList.add('html-fullscreen'));
  wv.addEventListener('leave-html-full-screen', () => document.body.classList.remove('html-fullscreen'));
}

function onTabUrl(tab, url) {
  tab.url = url;
  tab.showingStart = false;
  recordVisit(tab);
  renderTabs();
  if (tab.id === state.activeId) {
    updateToolbar();
    onActivePageChanged();
  }
  saveSessionSoon();
}

function activateTab(id) {
  const tab = getTab(id);
  if (!tab) return;
  const changed = state.activeId !== id;
  const spaceChanged = tab.space !== state.currentSpace;
  state.activeId = id;
  state.currentSpace = tab.space; // picking a tab in another space (e.g. from the command bar) switches to it
  state.spaceActive[tab.space] = id;
  closeWorkspace(); // picking a tab always goes back to browsing
  if (state.split && !inSplit(id)) state.split = null; // choosing another tab leaves split view
  tab.lastActive = Date.now();
  if (tab.url && !tab.webview && !tab.showingStart) createWebview(tab, tab.url); // wake a sleeping tab
  layoutPanes();
  if (changed) {
    closeFind();
    showStatusUrl('');
    document.body.classList.remove('html-fullscreen');
  }
  if (spaceChanged) onSpaceChanged();
  renderTabs();
  updateToolbar();
  if (changed) onActivePageChanged();
  saveSessionSoon();
}

function closeTab(id) {
  const i = state.tabs.findIndex((t) => t.id === id);
  if (i < 0) return;
  if (inSplit(id)) exitSplit();
  const tab = state.tabs[i];
  const order = spaceTabs(tab.space);
  const next = order[order.indexOf(tab) + 1] ?? order[order.indexOf(tab) - 1]; // stays in the same space
  if (isWebUrl(tab.url) && !tab.private) {
    state.closed.push({ url: tab.url, title: tab.title, favicon: tab.favicon, pinned: tab.pinned, position: i, identity: tab.identity, space: tab.space });
    if (state.closed.length > 25) state.closed.shift();
  }
  tab.webview?.remove();
  state.tabs.splice(i, 1);
  // Last private tab gone: wipe its cookies and site data now, not at quit.
  if (tab.private && !state.tabs.some((t) => t.private)) {
    window.jape.endPrivate(partitionFor(tab));
    state.privateId = null;
  }
  if (state.activeId === id) {
    if (next) activateTab(next.id);
    else createTab();
  } else {
    renderTabs();
  }
  saveSessionSoon();
}

// The tab comes back in the space it was closed from (or the current one, if that space is gone).
function reopenClosedTab() {
  const last = state.closed.pop();
  if (last) createTab({ ...last, space: spaceById(last.space) ? last.space : state.currentSpace });
}

function sleepTab(tab) {
  if (!tab.webview || tab.id === state.activeId) return;
  tab.webview.remove();
  Object.assign(tab, { webview: null, wcId: null, ready: false, loading: false, audible: false });
  renderTabs();
}

// Tabs you haven't looked at for a while go to sleep, unless they're playing sound.
function sleepIdleTabs({ all = false } = {}) {
  let count = 0;
  for (const tab of state.tabs) {
    const idle = all || Date.now() - tab.lastActive > sleepAfterMs();
    if (tab.webview && tab.id !== state.activeId && !inSplit(tab.id) && !tab.audible && idle) {
      sleepTab(tab);
      count++;
    }
  }
  return count;
}

function cycleTab(step) {
  const order = spaceTabs();
  if (order.length < 2) return;
  const i = order.findIndex((t) => t.id === state.activeId);
  activateTab(order[(i + step + order.length) % order.length].id);
}

function selectTabNumber(n) {
  const order = spaceTabs();
  // Like Chrome, ⌘9 always means the last tab.
  const tab = n === 9 ? order[order.length - 1] : order[n - 1];
  if (tab) activateTab(tab.id);
}

const visualOrder = () => [...state.tabs.filter((t) => t.pinned), ...state.tabs.filter((t) => !t.pinned)];

function normalizeOrder() {
  state.tabs = visualOrder();
}

function togglePin(tab = activeTab()) {
  if (!tab) return;
  tab.pinned = !tab.pinned;
  state.tabs.splice(state.tabs.indexOf(tab), 1);
  // Newly pinned tabs go to the end of the pinned grid; unpinned ones to the top of the list.
  state.tabs.splice(pinnedCount(), 0, tab);
  normalizeOrder();
  renderTabs();
  saveSessionSoon();
}

function toggleMute(tab = activeTab()) {
  if (!tab) return;
  tab.muted = !tab.muted;
  if (tab.ready) tab.webview.setAudioMuted(tab.muted);
  renderTabs();
}

function duplicateTab(tab = activeTab()) {
  if (tab?.url) createTab({ url: tab.url, title: tab.title, favicon: tab.favicon, position: state.tabs.indexOf(tab) + 1, space: tab.space, identity: tab.identity, private: tab.private });
}

// "Close other tabs" and "close tabs below" only touch the space you're looking at.
function closeOtherTabs(tab) {
  for (const t of spaceTabs(tab.space)) if (t !== tab && !t.pinned) closeTab(t.id);
  activateTab(tab.id);
}

function closeTabsBelow(tab) {
  const order = spaceTabs(tab.space);
  for (const t of order.slice(order.indexOf(tab) + 1)) if (!t.pinned) closeTab(t.id);
}

// Tidy: close tabs that show exactly the same page as another tab in this space (keeping the one you're on).
function tidyTabs() {
  const seen = new Set();
  const active = activeTab();
  if (active?.url) seen.add(active.url);
  let closed = 0;
  for (const tab of spaceTabs()) {
    if (tab === active) continue;
    const key = tab.url ?? '(new tab)';
    if (seen.has(key)) {
      closeTab(tab.id);
      closed++;
    } else {
      seen.add(key);
    }
  }
  toast(closed ? `Closed ${closed} duplicate tab${closed === 1 ? '' : 's'}` : 'No duplicate tabs');
}

// ---------- history + session ----------

function recordVisit(tab) {
  if (!isWebUrl(tab.url) || tab.private) return; // private tabs leave no history
  const entry = { url: tab.url, title: tab.title, favicon: tab.favicon };
  window.jape.visit(entry);
  // Keep the local copy (used by the command bar and start page) in step with the stored one.
  const recent = state.history.find((h) => h.url === entry.url && Date.now() - h.visitedAt < 30 * 60 * 1000);
  if (recent) {
    if (entry.title) recent.title = entry.title;
    if (entry.favicon) recent.favicon = entry.favicon;
  } else {
    state.history.unshift({ ...entry, visitedAt: Date.now() });
  }
}

const saveSessionSoon = debounce(() => {
  const saved = visualOrder().filter((t) => isWebUrl(t.url) && !t.private);
  window.jape.saveSession({
    tabs: saved.map((t) => ({ url: t.url, title: t.title, favicon: t.favicon, pinned: t.pinned, identity: t.identity, space: t.space })),
    active: Math.max(0, saved.indexOf(activeTab())),
  });
}, 1000);

// ---------- navigation (always acts on the active tab) ----------

function navigate(input, { newTab = false } = {}) {
  const url = toUrl(input, state.settings.searchEngine);
  if (!url) return;
  closePanels();
  const tab = newTab || !activeTab() ? createTab() : activeTab();
  loadInTab(tab, url);
}

function loadInTab(tab, url) {
  if (tab.id === state.activeId) closeWorkspace();
  tab.showingStart = false;
  tab.error = null;
  tab.url = url;
  if (!tab.webview) createWebview(tab, url);
  else if (tab.ready) tab.webview.loadURL(url).catch(() => {}); // failures arrive via did-fail-load
  else tab.webview.src = url;
  el.address.blur();
  renderTabs();
  if (tab.id === state.activeId) {
    updateToolbar();
    onActivePageChanged();
  }
  saveSessionSoon();
}

function goBack() {
  const tab = activeTab();
  if (!tab || tab.showingStart) return;
  if (tab.ready && tab.webview.canGoBack()) {
    tab.error = null;
    tab.webview.goBack();
  } else {
    showHome(); // the start page sits "before" the first page in a tab's history
  }
}

function goForward() {
  const tab = activeTab();
  if (!tab) return;
  if (tab.showingStart) {
    if (tab.webview) {
      tab.showingStart = false;
      updateToolbar();
      onActivePageChanged();
    }
  } else if (tab.ready && tab.webview.canGoForward()) {
    tab.webview.goForward();
  }
}

function reloadOrStop({ hard = false } = {}) {
  const tab = activeTab();
  if (!tab || tab.showingStart) return;
  if (tab.loading && tab.ready) tab.webview.stop();
  else if (tab.error) loadInTab(tab, tab.error.url);
  else if (tab.ready) hard ? tab.webview.reloadIgnoringCache() : tab.webview.reload();
}

function showHome() {
  const tab = activeTab();
  if (!tab) return;
  closeWorkspace();
  if (inSplit(tab.id)) exitSplit();
  if (tab.loading && tab.ready) tab.webview.stop();
  tab.showingStart = true;
  tab.error = null;
  renderTabs();
  updateToolbar();
  onActivePageChanged();
}

function zoom(direction) {
  const tab = activeTab();
  if (!tab?.ready || tab.showingStart) return;
  const i = ZOOM_STEPS.findIndex((z) => z >= tab.zoom - 0.001);
  const next = direction === 0 ? 1 : ZOOM_STEPS[Math.min(Math.max(i + direction, 0), ZOOM_STEPS.length - 1)];
  tab.zoom = next;
  tab.webview.setZoomFactor(next);
  updateToolbar();
}

// ---------- toolbar ----------

let wasPrivateStart = false;
function updateToolbar() {
  const tab = activeTab();
  if (!tab) return;
  const wv = tab.webview;
  const wasStart = document.body.classList.contains('on-start');
  document.body.classList.toggle('on-start', tab.showingStart);
  document.body.classList.toggle('private-active', !!tab.private); // private tabs look different everywhere
  document.body.classList.toggle('loading', tab.loading && !tab.showingStart);
  if (tab.showingStart && (!wasStart || tab.private !== wasPrivateStart)) renderStart();
  wasPrivateStart = !!tab.private;

  const showError = !!tab.error && !tab.showingStart;
  el.errorPage.hidden = !showError;
  if (showError) {
    const { title, detail } = describeLoadError(tab.error);
    el.errorTitle.textContent = title;
    el.errorDetail.textContent = detail;
  }

  const shown = tab.showingStart ? '' : showError ? tab.error.url : tab.url ?? '';
  if (document.activeElement !== el.address) el.address.value = isRealPage(shown) ? shown : '';
  el.addressForm.dataset.secure = String(shown.startsWith('https://'));

  el.back.disabled = tab.showingStart;
  el.forward.disabled = tab.showingStart ? !wv : !(tab.ready && wv.canGoForward());
  el.reload.disabled = tab.showingStart;
  el.reload.title = tab.loading ? 'Stop' : 'Reload (⌘R)';

  const canMark = !tab.showingStart && !showError && isWebUrl(tab.url);
  const marked = canMark && state.bookmarks.some((b) => b.url === tab.url);
  el.star.disabled = !canMark;
  el.star.classList.toggle('on', marked);
  el.star.title = marked ? 'Remove bookmark (⌘D)' : 'Bookmark this page (⌘D)';

  el.zoomBtn.hidden = tab.zoom === 1 || tab.showingStart;
  el.zoomBtn.textContent = `${Math.round(tab.zoom * 100)}%`;

  el.shieldBtn.hidden = !canMark;
  el.shieldBtn.classList.toggle('off', !state.settings.adblock);
  el.shieldCount.textContent = tab.blocked > 999 ? '999+' : String(tab.blocked);
  el.shieldBtn.title = state.settings.adblock
    ? `${tab.blocked} ad${tab.blocked === 1 ? '' : 's'} & trackers blocked on this page`
    : 'Ad & tracker blocking is off (turn it on in Settings)';

  el.notesBtn.classList.toggle('has-dot', !tab.showingStart && !!state.notes[hostOf(tab.url)]);

  // Which identity (or private session) this tab browses as.
  const who = tab.private ? { name: 'Private', color: 'private' } : tab.identity !== 'default' ? identityById(tab.identity) : null;
  el.identityChip.hidden = !who;
  if (who) {
    el.identityChip.textContent = who.name;
    el.identityChip.className = `chip identity-chip ${tab.private ? 'is-private' : ''}`;
    el.identityChip.style.setProperty('--dot', IDENTITY_COLORS[who.color] ?? '#7c3aed');
    el.identityChip.title = tab.private ? 'Private tab: no history, cookies cleared when the last private tab closes' : `Browsing as ${who.name}`;
  }
  document.title = tab.showingStart ? APP_NAME : `${tabLabel(tab)} – ${APP_NAME}`;
  syncNav();
  window.dispatchEvent(new CustomEvent('jape-active-tab'));
}

// ---------- sidebar rendering ----------

let renderQueued = false;
function renderTabs() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    if (dragId != null) return; // never rebuild the list under a drag; dragend re-renders
    const shown = state.tabs.filter((t) => t.space === state.currentSpace);
    el.pinned.replaceChildren(...shown.filter((t) => t.pinned).map(pinnedTile));
    el.tabList.replaceChildren(...shown.filter((t) => !t.pinned).map(tabItem));
  });
}

function tabIcon(tab) {
  if (tab.loading) return h('span', { className: 'spinner tab-spinner' });
  if (!tab.url) return icon('tab', 'tab-default');
  return siteIcon(tab.favicon, tabLabel(tab), tab.url);
}

function tabClasses(tab, base) {
  return [
    base,
    tab.id === state.activeId && 'active',
    tab.url && !tab.webview && 'sleeping',
    tab.private && 'private',
    inSplit(tab.id) && 'in-split',
    tab.audible && 'audible',
  ].filter(Boolean).join(' ');
}

function tabItem(tab) {
  const li = h(
    'li',
    {
      className: tabClasses(tab, 'tab'),
      title: tab.url && !tab.webview ? `${tabLabel(tab)}\nSleeping: click to wake` : tabLabel(tab),
      draggable: true,
      onclick: () => activateTab(tab.id),
      onauxclick: (e) => e.button === 1 && closeTab(tab.id),
      oncontextmenu: (e) => {
        e.preventDefault();
        window.jape.showTabMenu({ id: tab.id, url: tab.url ?? '', pinned: tab.pinned, muted: tab.muted });
      },
    },
    h('span', { className: 'tab-icon' }, tabIcon(tab)),
    h('span', { className: 'tab-title' }, tabLabel(tab)),
    tab.private && h('span', { className: 'tab-badge private-badge', title: 'Private tab' }, icon('private')),
    !tab.private && tab.identity !== 'default' && h('span', { className: 'tab-identity', title: identityById(tab.identity).name, style: `background:${IDENTITY_COLORS[identityById(tab.identity).color]}` }),
    (tab.audible || tab.muted) &&
      h(
        'button',
        { className: 'tab-btn tab-audio', title: tab.muted ? 'Unmute tab' : 'Mute tab', onclick: (e) => (e.stopPropagation(), toggleMute(tab)) },
        icon(tab.muted ? 'muted' : 'speaker'),
      ),
    h('button', { className: 'tab-btn tab-close', title: 'Close tab (⌘W)', onclick: (e) => (e.stopPropagation(), closeTab(tab.id)) }, icon('close')),
  );
  makeDraggable(li, tab, 'y');
  return li;
}

function pinnedTile(tab) {
  const tile = h(
    'button',
    {
      className: tabClasses(tab, 'pinned-tab'),
      title: tabLabel(tab),
      draggable: true,
      onclick: () => activateTab(tab.id),
      onauxclick: (e) => e.button === 1 && closeTab(tab.id),
      oncontextmenu: (e) => {
        e.preventDefault();
        window.jape.showTabMenu({ id: tab.id, url: tab.url ?? '', pinned: true, muted: tab.muted });
      },
    },
    tabIcon(tab),
    (tab.audible || tab.muted) && h('span', { className: 'pinned-audio' }, icon(tab.muted ? 'muted' : 'speaker')),
  );
  makeDraggable(tile, tab, 'x');
  return tile;
}

// Drag a tab to reorder it; drag it into the grid at the top to pin it, or out of it to unpin.
function makeDraggable(node, tab, axis) {
  node.addEventListener('dragstart', (e) => {
    dragId = tab.id;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', tab.url ?? '');
    el.sidebar.classList.add('dragging');
  });
  node.addEventListener('dragend', endDrag);
  node.addEventListener('dragover', (e) => {
    if (dragId == null) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = node.getBoundingClientRect();
    const after = axis === 'x' ? e.clientX > rect.left + rect.width / 2 : e.clientY > rect.top + rect.height / 2;
    clearDropMarks();
    node.classList.add(after ? 'drop-after' : 'drop-before');
  });
  node.addEventListener('drop', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const after = node.classList.contains('drop-after');
    moveTab(dragId, tab.id, after, tab.pinned);
    endDrag();
  });
}

function setupDropZone(container, pinned) {
  container.addEventListener('dragover', (e) => {
    if (dragId == null) return;
    e.preventDefault();
    clearDropMarks();
    container.classList.add('drop-target');
  });
  container.addEventListener('dragleave', () => container.classList.remove('drop-target'));
  container.addEventListener('drop', (e) => {
    e.preventDefault();
    moveTab(dragId, null, true, pinned);
    endDrag();
  });
}

function moveTab(id, targetId, after, pinned) {
  const tab = getTab(id);
  if (!tab || id === targetId) return;
  state.tabs.splice(state.tabs.indexOf(tab), 1);
  tab.pinned = pinned;
  let to;
  if (targetId != null) to = state.tabs.indexOf(getTab(targetId)) + (after ? 1 : 0);
  else to = pinned ? pinnedCount() : state.tabs.length;
  state.tabs.splice(to, 0, tab);
  normalizeOrder();
  saveSessionSoon();
}

function clearDropMarks() {
  for (const n of document.querySelectorAll('.drop-before, .drop-after, .drop-target')) {
    n.classList.remove('drop-before', 'drop-after', 'drop-target');
  }
}

function endDrag() {
  dragId = null;
  el.sidebar.classList.remove('dragging');
  clearDropMarks();
  renderTabs();
}

// ---------- spaces: switching, editing, sidebar switcher ----------

/** Adopts the saved spaces at startup (the default space always exists). */
function loadSpaces(saved) {
  if (Array.isArray(saved?.spaces) && saved.spaces.length) state.spaces = saved.spaces;
  state.currentSpace = spaceById(saved?.active) ? saved.active : state.spaces[0].id;
  renderSpaces();
}

// Shows a space: back to the tab you last used there, or its first tab, or a new tab if it's empty.
function switchSpace(id) {
  const space = spaceById(id);
  if (!space) return;
  if (space.id === state.currentSpace && activeTab()?.space === space.id) return;
  const tabs = spaceTabs(space.id);
  const remembered = getTab(state.spaceActive[space.id]);
  const target = remembered?.space === space.id ? remembered : tabs.find((t) => !t.pinned) ?? tabs[0];
  if (target) activateTab(target.id);
  else createTab({ space: space.id });
  // With the sidebar hidden there's nothing else to show which space you're in.
  if (document.body.classList.contains('sidebar-collapsed')) toast(space.name);
}

function cycleSpace(step) {
  if (state.spaces.length < 2) return toast('Create a space with the button next to “Tabs” in the sidebar');
  const i = state.spaces.findIndex((s) => s.id === state.currentSpace);
  switchSpace(state.spaces[(i + step + state.spaces.length) % state.spaces.length].id);
}

function selectSpaceNumber(n) {
  // Like tabs, the 9th shortcut always means the last space.
  const space = n === 9 && state.spaces.length > 9 ? state.spaces[state.spaces.length - 1] : state.spaces[n - 1];
  if (space) switchSpace(space.id);
}

// The current space changed (a tab in another space was activated).
function onSpaceChanged() {
  renderSpaces();
  renderIdentityButton(); // a linked identity changes what new tabs open as
  saveSpacesSoon();
}

const saveSpacesSoon = debounce(() => window.jape.saveSpaces({ spaces: state.spaces, active: state.currentSpace }), 400);

/** Saves a new space list; the main process validates it and returns what was stored. */
async function persistSpaces(spaces) {
  state.spaces = spaces;
  const saved = await window.jape.saveSpaces({ spaces, active: state.currentSpace });
  state.spaces = saved.spaces;
  if (!spaceById(state.currentSpace)) state.currentSpace = state.spaces[0].id;
  renderSpaces();
  renderIdentityButton();
  return saved;
}

function nextSpaceColor() {
  const used = new Set(state.spaces.map((s) => s.color));
  return Object.keys(IDENTITY_COLORS).find((c) => c !== 'gray' && !used.has(c)) ?? 'blue';
}

/** Creates a space and switches to it (it starts with one new tab). */
async function createSpace({ name = '', color = nextSpaceColor(), identity = null } = {}) {
  if (state.spaces.length >= MAX_SPACES) {
    toast(`You can have up to ${MAX_SPACES} spaces`);
    return null;
  }
  const space = { id: randomId(), name: String(name).trim().slice(0, 40) || `Space ${state.spaces.length + 1}`, color, identity: identity || null };
  await persistSpaces([...state.spaces, space]);
  if (!spaceById(space.id)) return null;
  switchSpace(space.id);
  return spaceById(space.id);
}

async function updateSpace(id, patch) {
  const space = spaceById(id);
  if (!space) return null;
  const name = String(patch.name ?? space.name).trim().slice(0, 40) || space.name;
  await persistSpaces(state.spaces.map((s) => (s.id === id ? { ...s, ...patch, name } : s)));
  return spaceById(id);
}

// Deleting a space never closes anything: its tabs move to the default space, so nothing is lost by
// accident (Tidy or ⌘W clean up from there).
async function deleteSpace(id, { ask = true } = {}) {
  const space = spaceById(id);
  if (!space || id === 'default') return false;
  const home = spaceById('default');
  const tabs = state.tabs.filter((t) => t.space === id);
  const note = tabs.length ? ` Its ${tabs.length} tab${tabs.length === 1 ? '' : 's'} will move to ${home.name}.` : '';
  if (ask && !confirm(`Delete the space “${space.name}”?${note}`)) return false;
  for (const t of tabs) t.space = home.id;
  delete state.spaceActive[id];
  if (state.currentSpace === id) {
    const active = activeTab();
    if (active) activateTab(active.id); // the active tab is now in the default space, so that's where you land
    else switchSpace(home.id);
  }
  await persistSpaces(state.spaces.filter((s) => s.id !== id));
  renderTabs();
  saveSessionSoon();
  toast(`Deleted ${space.name}${tabs.length ? ` · tabs moved to ${home.name}` : ''}`);
  return true;
}

/** Moves a tab to another space (it keeps its identity: a page can't change session once loaded). */
function moveTabToSpace(tab, spaceId) {
  const space = spaceById(spaceId);
  if (!tab || !space || tab.space === space.id) return;
  if (inSplit(tab.id)) exitSplit();
  let next = null;
  const wasActive = tab.id === state.activeId;
  if (wasActive) {
    const order = spaceTabs(tab.space);
    next = order[order.indexOf(tab) + 1] ?? order[order.indexOf(tab) - 1];
  }
  tab.space = space.id;
  if (!state.spaceActive[space.id]) state.spaceActive[space.id] = tab.id;
  if (wasActive) {
    if (next) activateTab(next.id);
    else createTab();
  } else {
    renderTabs();
  }
  saveSessionSoon();
  toast(`Moved to ${space.name}`);
}

// The switcher only appears once there's a second space; until then the sidebar looks as it always did.
function renderSpaces() {
  const space = currentSpace();
  el.sidebar.style.setProperty('--space', IDENTITY_COLORS[space.color] ?? IDENTITY_COLORS.gray);
  const many = state.spaces.length > 1;
  document.body.classList.toggle('has-spaces', many);
  el.spaceBar.hidden = !many;
  el.newSpaceBtn.hidden = many;
  if (!many) return el.spaceBar.replaceChildren();
  const add = state.spaces.length < MAX_SPACES && h('button', { className: 'space-add', title: 'New space', 'aria-label': 'New space', onclick: (e) => openSpaceEditor(null, e.currentTarget) }, icon('plus'));
  el.spaceBar.replaceChildren(...state.spaces.map(spaceChip), ...(add ? [add] : []));
}

function spaceChip(space, i) {
  const active = space.id === state.currentSpace;
  const linked = linkedIdentity(space.id);
  const hint = [i < 9 && spaceKey(i + 1), linked && `new tabs open as ${identityById(linked).name}`].filter(Boolean).join(' · ');
  const chip = h(
    'button',
    {
      className: `space-chip${active ? ' active' : ''}`,
      style: `--dot:${IDENTITY_COLORS[space.color]}`,
      title: `${space.name}${hint ? ` (${hint})` : ''}${active ? '\nClick to edit' : ''}`,
      role: 'tab',
      'aria-selected': String(active),
      'aria-label': space.name,
      onclick: () => (active ? openSpaceEditor(space, chip) : switchSpace(space.id)),
      oncontextmenu: (e) => {
        e.preventDefault();
        openSpaceEditor(space, chip);
      },
    },
    h('span', { className: 'space-dot' }),
    active && h('span', { className: 'space-name ellipsis' }, space.name),
  );
  // Drop a dragged tab on a space to move it there.
  chip.addEventListener('dragover', (e) => {
    if (dragId == null || active) return;
    e.preventDefault();
    e.stopPropagation();
    clearDropMarks();
    chip.classList.add('drop-target');
  });
  chip.addEventListener('dragleave', () => chip.classList.remove('drop-target'));
  chip.addEventListener('drop', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const tab = getTab(dragId);
    endDrag();
    moveTabToSpace(tab, space.id);
  });
  return chip;
}

function closeSpaceEditor() {
  el.spaceMenu.hidden = true;
  el.spaceMenu.replaceChildren();
}

/** The popover for creating a space (space = null) or renaming, recolouring, linking or deleting one. */
function openSpaceEditor(space = null, anchor = null) {
  if (!space && state.spaces.length >= MAX_SPACES) return toast(`You can have up to ${MAX_SPACES} spaces`);
  closeIdentityMenu();
  const draft = space ? { ...space } : { name: '', color: nextSpaceColor(), identity: null };
  const save = async () => {
    const values = { name: name.value.trim() || name.placeholder, color: draft.color, identity: draft.identity };
    closeSpaceEditor();
    if (space) await updateSpace(space.id, values);
    else await createSpace(values);
  };
  const name = h('input', {
    className: 'field',
    value: draft.name,
    placeholder: space ? space.name : `Space ${state.spaces.length + 1}`,
    maxLength: 40,
    spellcheck: false,
    'aria-label': 'Space name',
    onkeydown: (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        save();
      }
    },
  });
  const swatches = h(
    'div',
    { className: 'space-swatches', role: 'radiogroup', 'aria-label': 'Colour' },
    ...Object.keys(IDENTITY_COLORS).map((color) =>
      h('button', {
        className: `space-swatch${color === draft.color ? ' selected' : ''}`,
        style: `--dot:${IDENTITY_COLORS[color]}`,
        title: color[0].toUpperCase() + color.slice(1),
        role: 'radio',
        'aria-checked': String(color === draft.color),
        onclick: (e) => {
          draft.color = color;
          for (const b of swatches.children) {
            b.classList.toggle('selected', b === e.currentTarget);
            b.setAttribute('aria-checked', String(b === e.currentTarget));
          }
        },
      }),
    ),
  );
  const who = h(
    'select',
    { className: 'field', 'aria-label': 'Linked identity', onchange: (e) => (draft.identity = e.target.value || null) },
    h('option', { value: '' }, 'Not linked'),
    ...state.identities.map((i) => h('option', { value: i.id }, i.name)),
  );
  who.value = linkedIdentity(space?.id) ?? '';
  el.spaceMenu.replaceChildren(
    h('div', { className: 'identity-menu-head' }, space ? 'Edit space' : 'New space'),
    name,
    h('div', { className: 'identity-menu-head' }, 'Colour'),
    swatches,
    h('div', { className: 'identity-menu-head' }, 'Linked identity'),
    who,
    h('p', { className: 'space-menu-hint muted small' }, 'New tabs in this space open signed in as this identity.'),
    h(
      'div',
      { className: 'space-menu-foot' },
      space && space.id !== 'default' && h('button', { className: 'secondary danger', onclick: () => (closeSpaceEditor(), deleteSpace(space.id)) }, 'Delete'),
      h('span', { className: 'spacer' }),
      h('button', { className: 'secondary', onclick: closeSpaceEditor }, 'Cancel'),
      h('button', { className: 'primary', onclick: save }, space ? 'Save' : 'Create'),
    ),
  );
  el.spaceMenu.hidden = false;
  // Below the switcher; if the sidebar is hidden, near the top of the window.
  const target = anchor ?? (el.spaceBar.hidden ? el.newSpaceBtn : el.spaceBar);
  const r = target.getBoundingClientRect();
  const onScreen = r.width > 0 && r.left >= 0;
  el.spaceMenu.style.top = `${Math.max(10, Math.min(onScreen ? r.bottom + 6 : 80, innerHeight - el.spaceMenu.offsetHeight - 10))}px`;
  name.focus();
  name.select();
}
