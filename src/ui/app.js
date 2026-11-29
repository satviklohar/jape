'use strict';

// Wiring: buttons, keyboard shortcuts (they arrive from the app menu so they work even while a
// web page has focus), messages from the main process, and startup.

const on = (id, event, handler) => $(id).addEventListener(event, handler);

// ---------- toolbar + sidebar ----------

on('address-form', 'submit', (e) => {
  e.preventDefault();
  navigate(el.address.value);
});
el.address.addEventListener('focus', () => setTimeout(() => el.address.select(), 0));
el.address.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    el.address.blur();
    updateToolbar();
  } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey || e.altKey)) {
    e.preventDefault();
    navigate(el.address.value, { newTab: true }); // ⌘↵ opens in a new tab
  }
});
on('search-form', 'submit', (e) => {
  e.preventDefault();
  navigate(ui.search.value);
});

el.back.addEventListener('click', goBack);
el.forward.addEventListener('click', goForward);
el.reload.addEventListener('click', () => reloadOrStop());
el.star.addEventListener('click', toggleBookmark);
el.zoomBtn.addEventListener('click', () => zoom(0));
el.shieldBtn.addEventListener('click', () => openPanel('settings'));
on('focus-btn', 'click', toggleFocusMode);
on('split-btn', 'click', toggleSplit);
// The padlock / page icon in the address bar opens Site information (connection, permissions, cookies).
on('site-info-btn', 'click', () => {
  if (window.japeBrowser.activeTab()) openTool('siteinfo');
});
on('tools-btn', 'click', (e) => {
  e.stopPropagation();
  toggleToolsMenu();
});
on('focus-exit', 'click', toggleFocusMode);
on('theme-btn', 'click', toggleTheme);
on('collapse-btn', 'click', () => setSidebarCollapsed(true));
on('expand-btn', 'click', () => setSidebarCollapsed(false));
on('command-btn', 'click', openPalette);
on('new-tab-btn', 'click', () => createTab());
on('new-private-btn', 'click', () => createTab({ private: true }));
on('private-search-form', 'submit', (e) => {
  e.preventDefault();
  navigate($('private-search').value); // the active tab is the private one
});
on('tidy-btn', 'click', tidyTabs);
on('new-space-btn', 'click', (e) => openSpaceEditor(null, e.currentTarget));
// Esc closes the space editor (and nothing behind it).
on('space-menu', 'keydown', (e) => {
  if (e.key !== 'Escape') return;
  e.stopPropagation();
  closeSpaceEditor();
});
on('profile-btn', 'click', () => togglePanel('settings'));
on('retry-btn', 'click', () => reloadOrStop());
on('error-home-btn', 'click', showHome);
for (const btn of document.querySelectorAll('[data-panel]')) btn.addEventListener('click', () => togglePanel(btn.dataset.panel));
for (const btn of document.querySelectorAll('.panel-close')) btn.addEventListener('click', closePanels);
for (const btn of document.querySelectorAll('.nav-chip[data-workspace]')) btn.addEventListener('click', () => openWorkspace(btn.dataset.workspace));
for (const btn of document.querySelectorAll('.nav-item')) {
  btn.addEventListener('click', () => {
    if (btn.dataset.nav === 'home') {
      closePanels();
      showHome();
      syncNav();
    } else {
      openWorkspace(btn.dataset.workspace, btn.dataset.section ?? null);
    }
  });
}

// Double-clicking empty space in the tab list opens a new tab.
el.tabList.addEventListener('dblclick', (e) => {
  if (e.target === el.tabList) createTab();
});
setupDropZone(el.pinned, true);
setupDropZone(el.tabList, false);

// Peek: with the sidebar hidden, hovering the left edge slides it in over the page.
on('peek-zone', 'mouseenter', () => {
  if (document.body.classList.contains('sidebar-collapsed')) document.body.classList.add('sidebar-peek');
});
el.sidebar.addEventListener('mouseleave', () => document.body.classList.remove('sidebar-peek'));

// ---------- panels ----------

ui.historySearch.addEventListener('input', debounce(renderHistory, 120));
on('clear-history-btn', 'click', clearHistory);
on('settings-clear-btn', 'click', clearHistory);
ui.notesText.addEventListener('input', debounce(saveNote, 300));

// Theme and color controls appear in both Settings and the setup wizard.
for (const b of document.querySelectorAll('.theme-choice button')) {
  b.addEventListener('click', () => setSetting({ theme: b.dataset.value === 'system' ? null : b.dataset.value }));
}
for (const b of document.querySelectorAll('.accent-choice button')) b.addEventListener('click', () => setSetting({ accent: b.dataset.value }));
on('engine-choice', 'change', (e) => setSetting({ searchEngine: e.target.value }));
on('adblock-toggle', 'change', (e) => {
  setSetting({ adblock: e.target.checked });
  toast(e.target.checked ? 'Blocking ads & trackers on new page loads' : 'Ad & tracker blocking turned off');
});
on('sleep-toggle', 'change', (e) => setSetting({ autoSleep: e.target.checked }));
on('sleep-after', 'change', (e) => setSetting({ sleepAfterMinutes: Number(e.target.value) }));
on('restore-toggle', 'change', (e) => setSetting({ restoreTabs: e.target.checked }));
on('sign-out-btn', 'click', signOut);
on('identity-btn', 'click', (e) => {
  e.stopPropagation();
  toggleIdentityMenu();
});
on('add-identity-btn', 'click', addIdentity);
on('shortcut-form', 'submit', addShortcut);
on('default-browser-btn', 'click', makeDefaultBrowser);
window.addEventListener('focus', () => openPanelName === 'settings' && renderDefaultBrowser());
document.addEventListener('mousedown', (e) => {
  if (!$('identity-menu').hidden && !e.target.closest('#identity-menu, #identity-btn')) closeIdentityMenu();
  if (!$('tools-menu').hidden && !e.target.closest('#tools-menu, #tools-btn')) closeToolsMenu();
  if (!$('space-menu').hidden && !e.target.closest('#space-menu')) closeSpaceEditor();
});
on('link-google-btn', 'click', signInWithGoogle);
systemDark.addEventListener('change', applyTheme);

// ---------- find, command bar, welcome ----------

ui.findInput.addEventListener('input', () => runFind(true));
ui.findInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') runFind(false, !e.shiftKey);
  else if (e.key === 'Escape') closeFind();
});
on('find-next', 'click', () => findStep(true));
on('find-prev', 'click', () => findStep(false));
on('find-close', 'click', closeFind);

ui.paletteInput.addEventListener('input', renderPalette);
ui.paletteInput.addEventListener('keydown', onPaletteKey);
ui.palette.addEventListener('mousedown', (e) => {
  if (e.target === ui.palette) closePalette();
});

// setup wizard
for (const b of document.querySelectorAll('[data-setup]')) b.addEventListener('click', () => setupNav(b.dataset.setup));
for (const b of document.querySelectorAll('#setup-engines button')) b.addEventListener('click', () => setSetting({ searchEngine: b.dataset.value }));
on('setup-adblock', 'change', (e) => setSetting({ adblock: e.target.checked }));
on('setup-restore', 'change', (e) => setSetting({ restoreTabs: e.target.checked }));
on('google-btn', 'click', signInWithGoogle);
on('google-found', 'click', useFoundGoogleAccount);
on('welcome-form', 'submit', submitWelcome);

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!$('space-menu').hidden) closeSpaceEditor();
  else if (!ui.palette.hidden) closePalette();
  else if (openPanelName) closePanels();
  else if (document.body.classList.contains('focus-mode')) toggleFocusMode();
});

// ---------- messages from the main process ----------

const COMMANDS = {
  newTab: () => createTab(),
  newPrivateTab: () => createTab({ private: true }),
  splitView: toggleSplit,
  readerView: () => openTool('reader'),
  screenshot: () => openTool('screenshot', { mode: 'visible' }),
  screenshotFull: () => openTool('screenshot', { mode: 'full' }),
  webPanels: () => openTool('panels'),
  focusSession: () => openTool('focus'),
  closeTab: () => state.activeId && closeTab(state.activeId),
  reopenTab: reopenClosedTab,
  nextTab: () => cycleTab(1),
  prevTab: () => cycleTab(-1),
  pinTab: () => togglePin(),
  duplicateTab: () => duplicateTab(),
  muteTab: () => toggleMute(),
  focusAddress: () => {
    document.body.classList.remove('focus-mode'); // the address bar is hidden in focus mode
    el.address.focus();
    el.address.select();
  },
  back: goBack,
  forward: goForward,
  reload: () => reloadOrStop(),
  hardReload: () => reloadOrStop({ hard: true }),
  home: showHome,
  find: openFind,
  findNext: () => findStep(true),
  findPrev: () => findStep(false),
  zoomIn: () => zoom(1),
  zoomOut: () => zoom(-1),
  zoomReset: () => zoom(0),
  commandBar: () => (ui.palette.hidden ? openPalette() : closePalette()),
  toggleSidebar,
  focusMode: toggleFocusMode,
  toggleTheme,
  bookmark: toggleBookmark,
  bookmarks: () => togglePanel('bookmarks'),
  history: () => togglePanel('history'),
  downloads: () => togglePanel('downloads'),
  notes: () => togglePanel('notes'),
  settings: () => togglePanel('settings'),
  tidy: tidyTabs,
  nextSpace: () => cycleSpace(1),
  prevSpace: () => cycleSpace(-1),
  newSpace: () => openSpaceEditor(),
  editSpace: () => openSpaceEditor(currentSpace()),
  signOut,
  pageDevTools: () => {
    const tab = activeTab();
    if (tab?.ready && !tab.showingStart) tab.webview.openDevTools();
  },
};
for (let n = 1; n <= 9; n++) COMMANDS[`selectTab${n}`] = () => selectTabNumber(n);
for (let n = 1; n <= 9; n++) COMMANDS[`selectSpace${n}`] = () => selectSpaceNumber(n);

// A floating tool on screen (Peek, Reader, the screenshot editor) gets the keyboard first.
const OVERLAY_TOOL = '.ss-editor, .peek-backdrop, .rd-overlay, .reader-overlay';
const pressKey = (key, opts = {}) => document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...opts }));

window.jape.onCommand((name) => {
  if (!ui.welcome.hidden) return; // nothing works until the user has signed in
  if (document.querySelector(OVERLAY_TOOL)) {
    if (name === 'closeTab') return pressKey('Escape'); // ⌘W closes the tool, not the tab behind it
    if (name === 'toggleSidebar' && document.querySelector('.ss-editor')) return pressKey('s', { metaKey: true }); // ⌘S saves the screenshot
  }
  COMMANDS[name]?.();
});

window.jape.onTabCommand((command, id) => {
  const tab = getTab(id);
  if (!tab) return;
  ({
    new: () => createTab(),
    pin: () => togglePin(tab),
    duplicate: () => duplicateTab(tab),
    mute: () => toggleMute(tab),
    close: () => closeTab(id),
    closeOthers: () => closeOtherTabs(tab),
    closeBelow: () => closeTabsBelow(tab),
    split: () => enterSplit(activeTab(), tab),
  })[command]?.();
});

// Links opened with target=_blank, middle-click or the right-click menu.
window.jape.onOpenTab(({ url, search, background }) => {
  const target = search ? searchUrl(search, state.settings.searchEngine) : url;
  if (!target) return;
  // Links open in the same space and identity (or private session) as the page they came from.
  const opener = activeTab();
  const tab = createTab({ position: 'afterActive', background: !!background, space: opener?.space, identity: opener?.identity, private: !!opener?.private });
  loadInTab(tab, target);
  if (background) toast('Opened in a new tab');
});

window.jape.onDownload(onDownload);
setupDownloads(); // the downloads panel: search, filter, Clear list, and the saved list

// Shift-click (or "Peek Link"): preview the page in a floating window, in the same identity.
window.jape.onPeek(({ url }) => {
  const tab = activeTab();
  if (isWebUrl(url)) openTool('peek', { url, partition: tab ? partitionFor(tab) : 'persist:jape', private: !!tab?.private });
});

let blockedFrame = false;
window.jape.onBlocked((webContentsId) => {
  const tab = state.tabs.find((t) => t.wcId === webContentsId);
  if (!tab) return;
  tab.blocked++;
  if (tab.id === state.activeId && !blockedFrame) {
    blockedFrame = true;
    requestAnimationFrame(() => {
      blockedFrame = false;
      updateToolbar();
    });
  }
});

// ---------- startup ----------

(function init() {
  const startup = new URLSearchParams(location.search);
  document.documentElement.dataset.theme = startup.get('theme') === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.accent = startup.get('accent') || 'ocean';
  document.body.classList.toggle('mac', startup.get('platform') === 'darwin');
  document.body.classList.toggle('sidebar-collapsed', startup.get('sidebar') === 'collapsed');
  document.body.classList.add('on-start');
  renderQuickLinks();
  if (startup.get('signedIn') !== '1') showWelcome();

  Promise.all([window.jape.getStore(), window.jape.listIdentities()]).then(([data, identities]) => {
    state.identities = identities;
    state.currentIdentity = rememberedIdentity();
    loadSpaces(data.spaces);
    renderIdentityButton();
    Object.assign(state, {
      settings: data.settings,
      bookmarks: data.bookmarks,
      history: data.history,
      notes: data.notes,
      siteTimeToday: data.siteTimeToday,
    });
    setProfile(data.profile ?? null);
    applyTheme();
    syncSettings();

    // Restore last session's tabs asleep, so launch is instant; only the active one loads.
    const saved = data.settings.restoreTabs ? data.session?.tabs ?? [] : [];
    if (saved.length) {
      // Tabs saved before spaces existed (or from a space that's gone) land in the default space.
      const restored = saved.map((t) => createTab({ ...t, space: spaceById(t.space) ? t.space : 'default', background: true, sleep: true, position: state.tabs.length }));
      activateTab((restored[data.session.active] ?? restored[0]).id);
    } else {
      createTab();
    }
    renderStart();

    setInterval(tickSiteTime, TICK_SECONDS * 1000);
    setInterval(() => state.settings.autoSleep && sleepIdleTabs(), 60 * 1000);
  });
})();
