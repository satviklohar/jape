import { app, webContents, type BrowserWindow } from 'electron';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

// `npm run smoke` launches the real app with a throwaway profile and a hidden window, drives the
// UI through window.jape like a user would, and exits non-zero if anything fails. It never shows
// a window, so it can't interfere with someone using the computer.

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Runs inside Jape's UI page. Each check returns a string on failure.
const UI_CHECKS = String.raw`(async () => {
  const fail = [];
  const check = (ok, what) => { if (!ok) fail.push(what); };
  check(typeof window.jape === 'object', 'window.jape bridge missing');
  check(!document.getElementById('welcome').hidden, 'setup wizard not shown on first run');
  check(state.settings.searchEngine === 'google', 'default settings not loaded');

  const signIn = await window.jape.signIn('not-an-email');
  check(!!signIn.error, 'invalid email accepted');
  const ok = await window.jape.signIn('Smoke@Example.com');
  check(ok.profile && ok.profile.email === 'smoke@example.com', 'email sign-in failed');

  const marks = await window.jape.addBookmark({ url: 'https://example.com/', title: 'Example' });
  check(marks.length === 1, 'bookmark not saved');
  check((await window.jape.addBookmark({ url: 'javascript:alert(1)' })).length === 1, 'non-web bookmark accepted');

  const s = await window.jape.setSettings({ accent: 'ocean', searchEngine: 'nope', bogus: true });
  check(s.accent === 'ocean' && s.searchEngine === 'google' && !('bogus' in s), 'settings validation');

  window.jape.visit({ url: 'https://example.com/a', title: 'A' });
  // visit() is a one-way message: on a slow machine the next request can be answered first, so wait for it.
  let visits = 0;
  for (let i = 0; i < 30 && visits !== 1; i++) {
    visits = (await window.jape.getHistory()).length;
    if (visits !== 1) await wait(100);
  }
  check(visits === 1, 'history visit not recorded');
  window.jape.setNote('example.com', 'hello');
  check((await window.jape.getStore()).notes['example.com'].text === 'hello', 'note not saved');

  check(state.tabs.some((t) => t.url === 'https://example.com/?from-another-app'), 'link from another app did not open');
  const def = await window.jape.defaultBrowserStatus();
  check(typeof def.canSet === 'boolean' && def.isDefault === false, 'default browser status: ' + JSON.stringify(def)); // canSet is true only in the installed app

  // Jape's own interface can't get the camera (or any other powerful permission).
  const camera = await navigator.mediaDevices.getUserMedia({ video: true }).then(() => 'granted', (e) => e.name);
  check(camera !== 'granted', 'Jape UI was given the camera');

  // Identities and private tabs each browse in their own session.
  const ids = await window.jape.saveIdentity({ id: 'smokeid01', name: 'Client A', color: 'green' });
  check(Array.isArray(ids) && ids.length === 2, 'identity not saved: ' + JSON.stringify(ids));
  state.identities = ids;
  const idTab = createTab({ url: 'https://example.com/', identity: 'smokeid01', background: true });
  check(idTab.webview.getAttribute('partition') === 'persist:jape-id-smokeid01', 'identity tab partition: ' + idTab.webview.getAttribute('partition'));
  const blankPrivate = createTab({ private: true });
  check(document.body.classList.contains('private-active') && getComputedStyle(document.getElementById('private-page')).display === 'block', 'private tab did not show the private page');
  closeTab(blankPrivate.id);
  check(!document.body.classList.contains('private-active'), 'private styling stayed after leaving the private tab');
  const privTab = createTab({ url: 'https://example.com/', private: true, background: true });
  check(/^jape-private-[a-z0-9]{12}$/.test(privTab.webview.getAttribute('partition')), 'private tab partition');
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); // the sidebar redraws on the next frame
  check(!!document.querySelector('.tab.private .private-badge'), 'private tab not marked in the sidebar');
  closeTab(privTab.id);
  check(state.privateId === null, 'private session not ended');

  // Split view shows two tabs side by side, and leaves when another tab is picked.
  const left = createTab({ url: 'https://example.com/?left', background: true });
  enterSplit(left, idTab);
  check(document.body.classList.contains('split') && left.webview.classList.contains('split-left') && idTab.webview.classList.contains('split-right'), 'split view layout');
  check(state.activeId === left.id, 'split view focus');
  activateTab(idTab.id);
  check(!!state.split && document.body.dataset.splitFocus === 'right', 'split view focus switch');
  activateTab(state.tabs.find((t) => t !== left && t !== idTab).id);
  check(!state.split && !document.body.classList.contains('split'), 'split view did not end');
  closeTab(left.id);
  closeTab(idTab.id);

  // Spaces: separate sets of tabs. A new space is made in its editor; new tabs land in the current
  // space with its linked identity; switching back shows the original tabs; deleting moves tabs home.
  {
    const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const listed = () => document.querySelectorAll('#tab-list .tab').length + document.querySelectorAll('#pinned .pinned-tab').length;
    check(state.spaces.length === 1 && document.getElementById('space-bar').hidden && !document.getElementById('new-space-btn').hidden, 'one default space at first, switcher hidden');
    const homeTab = createTab({ url: 'https://example.com/?home' });
    const homeIds = spaceTabs().map((t) => t.id).join();
    document.getElementById('new-space-btn').click();
    const editor = document.getElementById('space-menu');
    check(!editor.hidden && editor.querySelectorAll('.space-swatch').length === 7 && !!editor.querySelector('select'), 'space editor did not open');
    editor.querySelector('input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    check(editor.hidden, 'space editor did not close on Esc');
    document.getElementById('new-space-btn').click();
    editor.querySelector('input').value = 'Work';
    editor.querySelector('.space-swatch[title="Blue"]').click();
    editor.querySelector('select').value = 'smokeid01';
    editor.querySelector('select').dispatchEvent(new Event('change'));
    [...editor.querySelectorAll('button')].find((b) => b.textContent === 'Create').click();
    for (let i = 0; i < 40 && state.spaces.length < 2; i++) await new Promise((r) => setTimeout(r, 50));
    await frame();
    const work = state.spaces.find((x) => x.name === 'Work');
    check(work && work.color === 'blue' && work.identity === 'smokeid01' && state.currentSpace === work.id, 'space not created / switched to: ' + JSON.stringify(state.spaces));
    check(!document.getElementById('space-bar').hidden && document.querySelectorAll('#space-bar .space-chip').length === 2 && document.querySelector('#space-bar .space-chip.active')?.textContent === 'Work', 'space switcher');
    check(activeTab().space === work?.id && activeTab().identity === 'smokeid01' && spaceTabs().length === 1, 'new space did not start with a tab in its identity');
    const workTab = createTab({ url: 'https://example.com/?work' });
    check(workTab.space === work?.id && workTab.webview.getAttribute('partition') === 'persist:jape-id-smokeid01', 'new tab not in the space / linked identity');
    check(document.getElementById('identity-name').textContent === 'Client A' && document.getElementById('identity-btn').classList.contains('linked'), 'identity button does not show the linked identity');
    const workPrivate = createTab({ private: true });
    check(workPrivate.space === work?.id, 'private tab not in the current space');
    closeTab(workPrivate.id);
    await frame();
    check(listed() === spaceTabs().length && listed() < state.tabs.length, 'sidebar does not show just this space');
    check((await window.jape.getStore()).spaces.spaces.some((x) => x.id === work?.id && x.identity === 'smokeid01'), 'space not saved');
    COMMANDS.selectSpace1();
    await frame();
    check(state.currentSpace === 'default' && activeTab() === homeTab && spaceTabs().map((t) => t.id).join() === homeIds && listed() === spaceTabs().length, 'switching back did not show the original tabs');
    check(document.getElementById('identity-name').textContent === 'Personal', 'identity button kept the other space’s identity');
    COMMANDS.nextSpace();
    check(state.currentSpace === work?.id && activeTab() === workTab, 'next space did not return to the last tab used there');
    closeTab(workTab.id);
    COMMANDS.prevSpace();
    reopenClosedTab();
    check(state.currentSpace === work?.id && activeTab().space === work?.id && activeTab().url === 'https://example.com/?work', 'closed tab did not reopen in its space');
    const all = window.japeBrowser.openTabs();
    check(all.some((t) => t.space === work?.id) && all.some((t) => t.space === 'default'), 'openTabs() should list every space');
    const moving = spaceTabs().length;
    const home = spaceTabs('default').length;
    check(await deleteSpace(work?.id, { ask: false }), 'space not deleted');
    await frame();
    check(state.spaces.length === 1 && state.currentSpace === 'default' && spaceTabs().length === home + moving && document.getElementById('space-bar').hidden, 'deleting a space should move its tabs home');
    check((await window.jape.getStore()).spaces.spaces.length === 1, 'deleted space still saved');
    for (const t of state.tabs.filter((t) => t.identity === 'smokeid01' || t === homeTab)) closeTab(t.id);
  }

  // A project's links reopen as tabs, in order, showing the first.
  const opened = window.japeBrowser.openUrls(['https://example.com/?p1', 'https://example.com/?p2', 'javascript:alert(1)']);
  check(opened === 2 && activeTab().url === 'https://example.com/?p1' && state.tabs.some((t) => t.url === 'https://example.com/?p2'), 'project tabs did not open');
  check(window.japeBrowser.openTabs().every((t) => t.private === false), 'tab list should mark private tabs');

  // Tools menu and Peek (Shift-click a link): a floating preview in the opener's session.
  document.getElementById('tools-btn').click();
  check(!document.getElementById('tools-menu').hidden && document.querySelectorAll('#tools-menu .identity-item').length >= 8, 'tools menu');
  closeToolsMenu();
  window.japeTools.open('peek', { url: 'https://example.com/?peek', partition: 'persist:jape' });
  await new Promise((r) => setTimeout(r, 300));
  const peekView = document.querySelector('.peek webview');
  check(peekView && peekView.getAttribute('partition') === 'persist:jape' && peekView.getAttribute('src') === 'https://example.com/?peek', 'peek did not open');
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  await new Promise((r) => setTimeout(r, 100));
  check(!document.querySelector('.peek'), 'peek did not close on Esc');

  // Focus session: example.com is blocked in every session, including private tabs, then freed.
  await window.japeApi.invoke('focus:start', 5, ['example.com']);
  await new Promise((r) => setTimeout(r, 300));
  check(!!document.querySelector('.focus-pill'), 'focus pill not shown');
  const blockedTabs = [createTab({ url: 'https://example.com/?focus' }), createTab({ url: 'https://www.example.com/?focus-private', private: true })];
  const onBlockPage = async (t) => {
    for (let i = 0; i < 60; i++) {
      if (t.ready && t.webview.getURL().startsWith('data:text/html')) return true;
      await new Promise((r) => setTimeout(r, 250));
    }
    return false;
  };
  for (const t of blockedTabs) check(await onBlockPage(t), 'focus session did not block ' + t.url);
  check(!blockedTabs.some((t) => t.title.includes('blocked')), 'block page title leaked into the tab');
  await window.japeApi.invoke('focus:end');
  await new Promise((r) => setTimeout(r, 300));
  check(!document.querySelector('.focus-pill'), 'focus pill stayed after the session ended');
  for (const t of blockedTabs) closeTab(t.id);

  // Web panels: a pinned app opens in the right-hand drawer, signed in with the default session.
  const panelList = await window.japeApi.invoke('panels:add', { name: 'Example', url: 'https://example.com/?panel' });
  check(Array.isArray(panelList) && panelList.length === 1, 'web panel not added: ' + JSON.stringify(panelList));
  window.japeTools.open('panels');
  let panelView = null;
  for (let i = 0; i < 20 && !panelView; i++) {
    await new Promise((r) => setTimeout(r, 200));
    document.querySelector('.wp-strip button[title*="Example"], .wp-strip button[aria-label*="Example"]')?.click();
    panelView = document.querySelector('.wp-main webview');
  }
  check(panelView && panelView.getAttribute('partition') === 'persist:jape', 'web panel did not open');
  window.japeTools.open('panels'); // toggles closed

  // Search shortcuts: "yt cats" searches YouTube; ordinary searches aren't hijacked; custom ones work.
  check(toUrl('yt lofi beats').startsWith('https://www.youtube.com/results?search_query=lofi%20beats'), 'yt shortcut');
  check(toUrl('@wiki Paris').startsWith('https://en.wikipedia.org/'), '@wiki shortcut');
  check(toUrl('a quick question', 'google').startsWith('https://www.google.com/search?q=a%20quick'), 'ordinary search was hijacked by a shortcut');
  const saved = await window.japeApi.invoke('search:save', { key: 'jira', name: 'Jira', url: 'https://example.atlassian.net/browse/%s' });
  await loadSearchShortcuts();
  check(Array.isArray(saved) && toUrl('jira APP-12') === 'https://example.atlassian.net/browse/APP-12', 'custom shortcut');
  check(!!(await window.japeApi.invoke('search:save', { key: 'bad', name: 'Bad', url: 'javascript:alert(1)%s' })).error, 'unsafe shortcut accepted');
  await setSetting({ sleepAfterMinutes: 30 });
  check($('sleep-after').value === '30' && $('sleep-help').textContent.includes('30 minutes'), 'sleep-after setting');
  await setSetting({ sleepAfterMinutes: 10 });
  syncSettings();
  await new Promise((r) => setTimeout(r, 400));
  const scRows = document.querySelectorAll('#shortcut-list li');
  check(scRows.length >= 13 && scRows[0].offsetHeight > 0, 'Settings shortcut list: ' + scRows.length + ' rows, height ' + (scRows[0]?.offsetHeight ?? 'none') + ', list display ' + getComputedStyle(document.getElementById('shortcut-list')).display);

  // PDFs open in the tab (Chromium's viewer) instead of downloading.
  const pdfTab = createTab({ url: window.__fakeApi + '/doc.pdf' });
  for (let i = 0; i < 60 && !(pdfTab.ready && !pdfTab.loading); i++) await new Promise((r) => setTimeout(r, 250));
  await new Promise((r) => setTimeout(r, 800));
  check(pdfTab.webview.getURL().endsWith('/doc.pdf') && !pdfTab.error, 'PDF did not open in the tab');

  // Send to phone: a QR code of the current page.
  window.japeTools.open('qr');
  let qr = null;
  for (let i = 0; i < 40 && !qr; i++) {
    await new Promise((r) => setTimeout(r, 150));
    qr = document.querySelector('.qr-card img');
  }
  check(!!qr && qr.src.startsWith('data:image/png'), 'send-to-phone QR code');
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  closeTab(pdfTab.id);

  // Reader view and Screenshot on a real article page.
  const art = createTab({ url: window.__fakeApi + '/article' });
  for (let i = 0; i < 60 && !(art.ready && !art.loading && art.title); i++) await new Promise((r) => setTimeout(r, 250));
  const waitFor = async (sel) => {
    for (let i = 0; i < 60; i++) {
      const el = document.querySelector(sel);
      if (el) return el;
      await new Promise((r) => setTimeout(r, 250));
    }
    return null;
  };
  window.japeTools.open('reader');
  const readerFrame = await waitFor('.rd-overlay iframe');
  check(readerFrame && readerFrame.getAttribute('sandbox') === '' && readerFrame.srcdoc.includes('Deep work is the ability') && !readerFrame.srcdoc.includes('window.evil'), 'reader view');
  window.jape.onCommand && document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await new Promise((r) => setTimeout(r, 200));
  check(!document.querySelector('.rd-overlay'), 'reader did not close');
  for (const mode of ['visible', 'full']) {
    window.japeTools.open('screenshot', { mode });
    const canvas = await waitFor('.ss-editor canvas');
    check(!!canvas && canvas.width > 100 && canvas.height > 100, mode + ' screenshot did not open the editor');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    for (let i = 0; i < 20 && document.querySelector('.ss-editor'); i++) await new Promise((r) => setTimeout(r, 100));
    check(!document.querySelector('.ss-editor'), mode + ' screenshot editor did not close');
  }
  closeTab(art.id);

  // Security: a site must ask before getting notifications (localhost counts as secure).
  const permTab = createTab({ url: window.__fakeApi + '/notify' });
  for (let i = 0; i < 60 && !(permTab.ready && !permTab.loading); i++) await new Promise((r) => setTimeout(r, 250));
  const asked = permTab.webview.executeJavaScript('Notification.requestPermission()', true);
  const prompt = await waitFor('.sec-prompt');
  check(!!prompt && prompt.textContent.includes('127.0.0.1'), 'permission prompt did not appear');
  [...(prompt?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === 'Allow')?.click();
  check((await asked) === 'granted', 'notification permission not granted after Allow');
  check((await permTab.webview.executeJavaScript('Notification.requestPermission()', true)) === 'granted' && !document.querySelector('.sec-prompt'), 'remembered permission asked again');

  // Security: a script download waits for a decision. Discard first, then Keep.
  for (const choice of ['Discard', 'Keep']) {
    loadInTab(permTab, window.__fakeApi + '/install.sh?' + choice);
    const card = await waitFor('.dl-warning');
    check(!!card, 'download warning did not appear');
    [...(card?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === choice)?.click();
    for (let i = 0; i < 20 && document.querySelector('.dl-warning'); i++) await new Promise((r) => setTimeout(r, 200));
    await new Promise((r) => setTimeout(r, 1000));
  }
  // Downloads panel: the kept script is listed as completed with its size, the discarded one as
  // discarded; the filter and Remove from list work; a real download pauses, resumes, cancels and
  // retries from the panel's buttons.
  {
    const until = async (test, ms = 15000) => {
      for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) {
        const v = await test();
        if (v) return v;
      }
      return null;
    };
    const row = (id) => document.querySelector('#download-list .download[data-id="' + id + '"]');
    const press = (id, title) => row(id)?.querySelector('button[title="' + title + '"]')?.click();
    const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const list = await window.jape.listDownloads();
    const kept = list.find((d) => d.filename === 'install.sh' && d.state === 'completed');
    const dropped = list.find((d) => d.state === 'cancelled' && d.discarded);
    check(kept && kept.total === 21 && !kept.deleted && !kept.private, 'kept download not listed as completed: ' + JSON.stringify(list.map((d) => [d.filename, d.state, d.total])));
    check(!!dropped, 'discarded download not listed');
    openPanel('downloads');
    await frame();
    check(kept && row(kept.id)?.dataset.state === 'done' && row(kept.id).textContent.includes('21 bytes'), 'downloads panel: kept file row ' + (kept && row(kept.id)?.textContent));
    check(dropped && row(dropped.id)?.textContent.includes('Discarded'), 'downloads panel: discarded row');
    document.querySelector('#download-filter [data-filter="failed"]').click();
    check(kept && dropped && !row(kept.id) && !!row(dropped.id), 'downloads filter: Failed');
    document.querySelector('#download-filter [data-filter="done"]').click();
    check(kept && dropped && !!row(kept.id) && !row(dropped.id), 'downloads filter: Completed');
    document.querySelector('#download-filter [data-filter="all"]').click();
    const search = document.getElementById('download-search');
    search.value = 'nothing-matches-this';
    renderDownloads();
    check(!document.querySelector('#download-list .download'), 'downloads search');
    search.value = '';
    renderDownloads();
    if (dropped) {
      press(dropped.id, 'Remove from list');
      await until(() => !row(dropped.id), 3000);
      check(!row(dropped.id) && !(await window.jape.listDownloads()).some((d) => d.id === dropped.id), 'Remove from list');
    }

    // Pause, then Resume, a download that takes a couple of seconds.
    const SLOW = 16 * 16384;
    loadInTab(permTab, window.__fakeApi + '/slow.bin?a');
    const slow = await until(() => [...state.downloads.values()].find((d) => d.filename === 'slow.bin' && d.state === 'progressing' && d.received > 0));
    check(!!slow, 'slow download did not start');
    if (slow) {
      await until(() => row(slow.id)?.querySelector('button[title="Pause"]'), 3000);
      press(slow.id, 'Pause');
      check(!!(await until(() => state.downloads.get(slow.id)?.paused && row(slow.id)?.dataset.state === 'paused', 5000)), 'Pause did not pause');
      await until(() => row(slow.id)?.querySelector('button[title="Resume"]'), 3000);
      press(slow.id, 'Resume');
      const done = await until(() => state.downloads.get(slow.id)?.state === 'completed' && row(slow.id)?.dataset.state === 'done', 20000);
      check(done && state.downloads.get(slow.id).total === SLOW && row(slow.id)?.textContent.includes('262 KB'), 'resumed download did not finish: ' + JSON.stringify(state.downloads.get(slow.id)));
    }

    // Cancel, then Retry: the same row downloads it again.
    loadInTab(permTab, window.__fakeApi + '/slow.bin?b');
    const second = await until(() => [...state.downloads.values()].find((d) => d.filename === 'slow (1).bin' && d.state === 'progressing'));
    check(!!second, 'second slow download did not start');
    if (second) {
      await until(() => row(second.id)?.querySelector('button[title="Cancel"]'), 3000);
      press(second.id, 'Cancel');
      check(!!(await until(() => state.downloads.get(second.id)?.state === 'cancelled' && row(second.id)?.querySelector('button[title="Retry"]'), 5000)), 'Cancel did not cancel');
      press(second.id, 'Retry');
      const again = await until(() => state.downloads.get(second.id)?.state === 'completed', 20000);
      check(again && state.downloads.get(second.id).filename === 'slow (1).bin', 'Retry did not download again: ' + JSON.stringify(state.downloads.get(second.id)));
      check([...state.downloads.values()].filter((d) => d.filename.startsWith('slow')).length === 2, 'Retry added a second row');
    }
    closePanels();
  }
  closeTab(permTab.id);

  // Security: http:// is upgraded to https:// (needs internet; reported separately).
  const upgradeTab = createTab({ url: 'http://example.com/?https-only' });
  let upgraded = false;
  for (let i = 0; i < 60 && !upgraded; i++) {
    await new Promise((r) => setTimeout(r, 250));
    upgraded = upgradeTab.ready && upgradeTab.webview.getURL().startsWith('https://example.com/');
  }
  window.__smokeUpgraded = upgraded;
  closeTab(upgradeTab.id);

  // HTTPS-Only warning page for a site without https, and its "Continue" link (needs internet).
  const plainTab = createTab({ url: 'http://neverssl.com/' });
  let warned = false;
  for (let i = 0; i < 80 && !warned; i++) {
    await new Promise((r) => setTimeout(r, 250));
    warned = plainTab.ready && plainTab.webview.getURL().startsWith('data:text/html');
  }
  let continued = false;
  if (warned) {
    await plainTab.webview.executeJavaScript('document.querySelector(\'a[href^="http://neverssl.com"]\')?.click()', true);
    for (let i = 0; i < 60 && !continued; i++) {
      await new Promise((r) => setTimeout(r, 250));
      continued = /^http:\/\/([a-z0-9-]+\.)*neverssl\.com\//.test(plainTab.webview.getURL()); // the site hops to a random subdomain
    }
    const exceptions = await window.japeApi.invoke('sec:httpsExceptions');
    continued = continued && exceptions.includes('neverssl.com');
  }
  window.__smokeHttpsWarning = !warned ? 'no warning (offline, or the site now supports https?)' : continued ? 'warning shown, Continue loaded the http page and remembered it' : 'warning shown but Continue failed';
  closeTab(plainTab.id);

  // Every workspace opens and renders.
  for (const name of ['business', 'developer', 'ai', 'passwords']) {
    openWorkspace(name);
    await new Promise((r) => setTimeout(r, 300));
    check(document.body.classList.contains('in-workspace'), name + ' workspace did not open');
    check(!!document.querySelector('.wk-host:not([hidden]) .wk-shell'), name + ' workspace did not render');
  }
  closeWorkspace();
  check(!document.body.classList.contains('in-workspace'), 'workspace did not close');

  // AI assistant end to end, against the local fake Anthropic server started below.
  const ai = await window.japeApi.invoke('ai:status');
  check(ai.configured && ai.source === 'env', 'AI key from environment not detected');
  const streamed = [];
  const off = window.japeApi.on('ai:event', (e) => e.requestId === 'smoke-1' && streamed.push(e.text));
  const answer = await window.japeApi.invoke('ai:run', 'smoke-1', { task: 'ask', input: 'Say hi', pages: [], history: [] });
  await new Promise((r) => setTimeout(r, 100)); // the reply can overtake the last streamed piece
  off();
  check(answer.text === 'Hello from Claude', 'AI answer: ' + JSON.stringify(answer));
  check(streamed.join('') === 'Hello from Claude' && streamed.length === 2, 'AI answer did not stream: ' + JSON.stringify(streamed));
  check(!!(await window.japeApi.invoke('ai:run', 'smoke-2', { task: 'compare', pages: [] })).error, 'AI accepted an invalid request');
  check(await window.japeApi.invoke('nope:x').then(() => false, () => true), 'workspace bridge allowed an unknown channel');

  // Developer: the API playground sends a real request from the main process.
  const sent = await window.japeApi.invoke('dev:send', { id: 'smoke-dev', method: 'POST', url: window.__fakeApi + '/echo', headers: [['content-type', 'application/json']], body: '{"hi":1}' });
  check(sent && sent.status === 200, 'API playground request: ' + JSON.stringify(sent).slice(0, 200));

  // Business: a client and an invoice with real totals.
  try {
    await window.japeApi.invoke('biz:setCompany', { name: 'Northwind Studio', email: 'hello@northwind.example', address: '12 Market Street\nBengaluru 560001', taxId: 'GSTIN 29ABCDE1234F1Z5', invoicePrefix: 'INV-', defaultCurrency: 'USD', paymentTermsDays: 14, paymentTerms: 'Bank transfer within 14 days.' });
    const client = await window.japeApi.invoke('biz:saveClient', { name: 'Ana Ruiz', company: 'Acme <Corp>', email: 'ana@acme.example', status: 'active' });
    const inv = await window.japeApi.invoke('biz:saveInvoice', {
      clientId: client.id, issueDate: '2026-11-27', dueDate: '2026-12-11', currency: 'USD', discountType: 'none', discountValue: 0,
      items: [{ description: 'Website redesign', quantity: 1, unitPrice: 240000, taxRate: 18 }, { description: 'Hosting setup <script>alert(1)</script>', quantity: 3, unitPrice: 4999, taxRate: 0 }],
      notes: 'Thank you for your business!',
    });
    check(inv.total === 240000 + 43200 + 3 * 4999 && inv.number === 'INV-0001', 'invoice total ' + inv.number + ' ' + inv.total);
    window.__smokeInvoiceId = inv.id;
    const client2 = await window.japeApi.invoke('biz:saveClient', { name: 'Leo Martin', company: 'Northwind Traders', email: 'leo@northwind.example', status: 'lead', followUpDate: '2026-11-25' });
    const project = await window.japeApi.invoke('biz:saveProject', { name: 'Acme website relaunch', clientId: client.id, status: 'active', color: '#2563eb', startDate: '2026-11-01', deadline: '2026-12-20', budget: 900000, description: 'New marketing site and CMS.' });
    await window.japeApi.invoke('biz:saveTask', { title: 'Homepage wireframes', projectId: project.id, dueDate: '2026-11-26', priority: 'high' });
    await window.japeApi.invoke('biz:saveTask', { title: 'Send proposal to Northwind', dueDate: '2026-11-30', priority: 'normal' });
    check(!!client2.id && !!project.id, 'business sample data');
  } catch (err) {
    check(false, 'business data: ' + err.message);
  }

  // A real web page in a real tab (needs internet; reported separately).
  const tab = createTab();
  loadInTab(tab, 'https://example.com/');
  const start = Date.now();
  while (Date.now() - start < 20000 && !(tab.ready && !tab.loading && tab.title)) await new Promise((r) => setTimeout(r, 250));
  const page = tab.title || null;
  return { fail, page };
})()`;

/** A stand-in for api.anthropic.com that streams a fixed answer and records what it was sent. */
async function startFakeAnthropic() {
  const requests: { headers: http.IncomingHttpHeaders; body: Record<string, unknown> }[] = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => { if (process.env.JAPE_SMOKE_VERBOSE) console.log('SMOKE server', req.method, req.url);
      // A tiny site with a login form, for the password manager checks.
      if (req.url?.startsWith('/login') && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'text/html' });
        return res.end('<!doctype html><title>Sign in</title><form method="post" action="/login"><input name="email" type="email" autocomplete="username"><input name="password" type="password" autocomplete="current-password"><button type="submit">Sign in</button></form>');
      }
      if (req.url?.startsWith('/login') && req.method === 'POST') {
        res.writeHead(302, { location: '/welcome' });
        return res.end();
      }
      if (req.url?.startsWith('/doc.pdf')) {
        res.writeHead(200, { 'content-type': 'application/pdf' });
        return res.end('%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 144]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
      }
      if (req.url?.startsWith('/notify')) {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        return res.end('<!doctype html><title>Notify</title><p>Permission test</p>');
      }
      // A download that takes a while (16 × 16 KB, one piece every ?every= ms), for pause/resume/retry.
      if (req.url?.startsWith('/slow.bin')) {
        const every = Number(new URL(req.url, 'http://x').searchParams.get('every')) || 120;
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': String(16 * 16384), 'content-disposition': 'attachment; filename="slow.bin"' });
        let sent = 0;
        const timer = setInterval(() => {
          if (res.destroyed || sent >= 16) {
            clearInterval(timer);
            return void res.end();
          }
          res.write(Buffer.alloc(16384, sent++));
        }, every);
        res.on('close', () => clearInterval(timer));
        return;
      }
      if (req.url?.startsWith('/install.sh')) {
        res.writeHead(200, { 'content-type': 'application/x-sh', 'content-disposition': 'attachment; filename="install.sh"' });
        return res.end('#!/bin/sh\necho hello\n');
      }
      if (req.url?.startsWith('/article')) {
        const para = '<p>Deep work is the ability to focus without distraction on a cognitively demanding task. It is a skill that allows you to quickly master complicated information and produce better results in less time.</p>';
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        return res.end(`<!doctype html><meta charset="utf-8"><title>On Deep Work</title><nav><a href="/">Home</a> · <a href="/about">About</a></nav><article><h1>On Deep Work</h1><p class="byline">By Ana Ruiz</p>${para.repeat(14)}<script>window.evil = 1</script></article><footer>© 2026</footer>`);
      }
      if (req.url?.startsWith('/welcome')) {
        res.writeHead(200, { 'content-type': 'text/html' });
        return res.end('<!doctype html><title>Welcome</title><h1>Signed in</h1>');
      }
      let body: Record<string, unknown> = {};
      try {
        body = JSON.parse(raw || '{}');
      } catch {
        // not JSON (e.g. a form post): ignore
      }
      requests.push({ headers: req.headers, body });
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const send = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      send('message_start', { message: { id: 'msg_smoke', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 5, output_tokens: 0 } } });
      send('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
      send('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'Hello ' } });
      send('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'from Claude' } });
      send('content_block_stop', { index: 0 });
      send('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 4 } });
      send('message_stop', {});
      res.end();
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests, close: () => server.close() };
}

/**
 * Password manager end to end: type a login into a real page with trusted input, accept the
 * "Save password?" prompt, then check autofill on the next visit — and that private tabs get none.
 */
async function passwordFlow(win: BrowserWindow, site: string): Promise<string[]> {
  const fail: string[] = [];
  const ui = (code: string) => win.webContents.executeJavaScript(code);
  const until = async (test: () => Promise<unknown>, ms = 10000) => {
    for (const end = Date.now() + ms; Date.now() < end; await wait(200)) if (await test()) return true;
    return false;
  };
  const openLogin = async (isPrivate: boolean) => {
    const id = await ui(`createTab({ url: ${JSON.stringify(`${site}/login`)}, private: ${isPrivate} }).id`);
    let wcId: number | null = null;
    await until(async () => (wcId = await ui(`(() => { const t = getTab(${id}); return t && t.ready && !t.loading ? t.wcId : null })()`)));
    return { id, wc: wcId ? webContents.fromId(wcId) : undefined };
  };
  const field = (name: string) => `document.querySelector('[name=${name}]')`;

  step('password: open login page');
  const login = await openLogin(false);
  if (!login.wc) {
    for (const wc of webContents.getAllWebContents()) {
      console.log(`SMOKE debug wc ${wc.id} type=${wc.getType()} url=${wc.getURL()} loading=${wc.isLoading()} crashed=${wc.isCrashed()} pid=${wc.getOSProcessId()} waiting=${wc.isWaitingForResponse()}`);
    }
    const t = await ui(`(() => { const t = getTab(${login.id}); return t && JSON.stringify({ url: t.url, ready: t.ready, loading: t.loading, error: t.error, wv: !!t.webview, partition: t.webview?.getAttribute('partition') }) })()`);
    return ['password check: login page did not load ' + t];
  }
  await wait(500);
  await login.wc.executeJavaScript(`${field('email')}.focus()`);
  await login.wc.insertText('ana@example.com');
  await login.wc.executeJavaScript(`${field('password')}.focus()`);
  await login.wc.insertText('s3cret-Pass-123');
  for (const type of ['keyDown', 'char', 'keyUp'] as const) login.wc.sendInputEvent({ type, keyCode: type === 'char' ? '\r' : 'Return' });

  if (process.env.JAPE_DEBUG_PW) {
    const { safeStorage } = await import('electron');
    const fs = await import('node:fs');
    const scripts = login.wc.session.getPreloadScripts();
    console.log('PWDBG encryption:', await safeStorage.isAsyncEncryptionAvailable(), '| preloads:', JSON.stringify(scripts.map((x) => ({ id: x.id, type: x.type, file: x.filePath, exists: fs.existsSync(x.filePath) }))));
    console.log('PWDBG page sees:', await login.wc.executeJavaScript('JSON.stringify({ email: document.activeElement?.name, fields: document.querySelectorAll("input").length })'));
  }
  step('password: submitted');
  if (!(await until(() => ui(`!!document.querySelector('.pw-prompt')`)))) fail.push('password check: "Save password?" prompt did not appear');
  else {
    await ui(`[...document.querySelectorAll('.pw-prompt button')].find((b) => /^(Save|Update)/.test(b.textContent.trim())).click()`);
    const saved = await until(async () => {
      const state = await ui(`window.japeApi.invoke('pw:state')`);
      return JSON.stringify(state).includes('ana@example.com');
    }, 4000);
    if (!saved) fail.push('password check: login was not saved');
  }

  step('password: autofill');
  // Next visit: the form is filled in.
  await ui(`loadInTab(getTab(${login.id}), ${JSON.stringify(`${site}/login`)})`);
  const filled = await until(async () => (await login.wc!.executeJavaScript(`${field('password')}?.value ?? ''`)) === 's3cret-Pass-123');
  if (!filled) fail.push('password check: autofill did not fill the saved password');

  step('password: private');
  // Private tabs never get autofill.
  const priv = await openLogin(true);
  await wait(1500);
  if (!priv.wc || (await priv.wc.executeJavaScript(`${field('password')}.value`)) !== '') fail.push('password check: private tab was autofilled');
  await ui(`closeTab(${login.id}); closeTab(${priv.id})`);
  return fail;
}

/** Long titles everywhere, where text is most likely to spill out of its box, and a signed-in profile. */
async function seedLongData(win: BrowserWindow) {
  const longTitle = 'An unusually long page title that keeps going and going to test how Jape handles overflowing text';
  await win.webContents.executeJavaScript(`(async () => {
    for (let i = 0; i < 6; i++) window.jape.visit({ url: 'https://example.com/a/really/long/path/' + 'segment-'.repeat(12) + i, title: ${JSON.stringify(longTitle)} + ' #' + i });
    await window.jape.addBookmark({ url: 'https://example.com/bookmark/' + 'x'.repeat(120), title: ${JSON.stringify(longTitle)} });
    await window.japeBrowser.reloadData();
    window.jape.setNote('example.com', ${JSON.stringify(longTitle)});
  })()`);
  await win.webContents.executeJavaScript(`setProfile({ email: 'alexandra.morgan-whitaker.consulting@example-company.com', name: 'Alexandra Morgan-Whitaker', picture: null, provider: 'google' }); undefined`);
}

const step = (name: string) => process.env.JAPE_SMOKE_VERBOSE && console.log(`SMOKE step: ${name}`);

export async function runSmokeTest(win: BrowserWindow): Promise<number> {
  // Never hang a test run: give up (and fail) after 4 minutes, 10 with the audit, 15 with screenshots.
  const limit = process.env.JAPE_SMOKE_SHOTS ? 900_000 : process.env.JAPE_SMOKE_AUDIT ? 600_000 : 240_000;
  setTimeout(() => {
    console.log('SMOKE FAILED (timed out)');
    app.exit(1);
  }, limit).unref();
  const errors: string[] = [];
  if (process.env.JAPE_SMOKE_VERBOSE) {
    app.on('web-contents-created', (_e, wc) => {
      if (wc.getType() !== 'webview') return;
      const log = (name: string, ...a: unknown[]) => console.log(`SMOKE wv${wc.id} ${name} ${a.map((x) => JSON.stringify(x)).join(' ').slice(0, 160)}`);
      for (const ev of ['did-start-loading', 'did-stop-loading', 'dom-ready', 'did-finish-load', 'unresponsive', 'destroyed'] as const) wc.on(ev as never, () => log(ev));
      wc.on('did-start-navigation', (d) => log('did-start-navigation', d.url));
      wc.on('did-fail-load', (_e2, code, desc, url) => log('did-fail-load', code, desc, url));
      wc.on('did-fail-provisional-load', (_e2, code, desc, url) => log('did-fail-provisional-load', code, desc, url));
      wc.on('render-process-gone', (_e2, d) => log('render-process-gone', d));
      wc.on('console-message', (e2) => log('console', e2.message));
      wc.on('preload-error', (_e2, f, err) => log('preload-error', f, err.message));
    });
  }
  const fake = await startFakeAnthropic();
  await win.webContents.executeJavaScript(`window.__fakeApi = ${JSON.stringify(fake.url)}`);
  process.env.ANTHROPIC_BASE_URL = fake.url;
  process.env.ANTHROPIC_API_KEY = 'sk-ant-smoke-test-key-0000000000000000';
  win.webContents.on('console-message', (e) => {
    if (e.level === 'error') errors.push(`${e.message} (${e.sourceId}:${e.lineNumber})`);
  });
  win.webContents.on('preload-error', (_e, file, err) => errors.push(`preload ${file}: ${err.message}`));
  win.webContents.on('render-process-gone', (_e, details) => errors.push(`UI renderer gone: ${details.reason}`));

  if (win.webContents.isLoading()) await new Promise<void>((r) => win.webContents.once('did-finish-load', () => r()));
  await wait(1500);

  // A link clicked in another app (Jape as the default browser) opens as a tab.
  app.emit('open-url', { preventDefault() {} }, 'https://example.com/?from-another-app');
  await wait(300);

  let result: { fail: string[]; page: string | null };
  step('ui checks');
  try {
    result = await win.webContents.executeJavaScript(UI_CHECKS);
  } catch (err) {
    result = { fail: [`UI checks threw: ${(err as Error).message}`], page: null };
  }
  // JAPE_SMOKE_SHOTS=<dir> also saves a screenshot of each screen (from the hidden window).
  const shotsDir = process.env.JAPE_SMOKE_SHOTS;
  if (shotsDir) {
    const fs = await import('node:fs');
    const path = await import('node:path');
    fs.mkdirSync(shotsDir, { recursive: true });
    win.setSize(1440, 900);
    await seedLongData(win);
    // Helpers inside the UI page: click a button by its label, pick a workspace section, press Esc.
    await win.webContents.executeJavaScript(String.raw`window.__qa = {
      label: (el) => (el.textContent || '').trim().replace(/\s+/g, ' '),
      btn(text, scope = document) {
        const b = [...scope.querySelectorAll('button')].filter((x) => x.offsetParent && !x.closest('[hidden]')).find((x) => this.label(x) === text || this.label(x).endsWith(text));
        if (b) b.click();
        return !!b;
      },
      rail(label) {
        const b = [...document.querySelectorAll('.wk-host:not([hidden]) .wk-rail-item')].find((x) => this.label(x).startsWith(label));
        if (b) b.click();
        return !!b;
      },
      row() { document.querySelector('.wk-host:not([hidden]) .wk-content tr.clickable')?.click(); },
      esc() { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); },
    }; undefined`);
    const shoot = async (name: string, js: string, settle = 900) => {
      step(`shot ${name}`);
      try {
        await Promise.race([win.webContents.executeJavaScript(`{ ${js} }; undefined`), wait(8000)]); // results (e.g. a tab with its webview) can't be sent back
      } catch (err) {
        console.log(`SMOKE shot ${name} failed: ${(err as Error).message}`);
      }
      await wait(settle);
      fs.writeFileSync(path.join(shotsDir, `${name}.png`), (await win.webContents.capturePage()).toPNG());
    };
    const run = (js: string) => win.webContents.executeJavaScript(`${js}; undefined`).catch(() => {});
    const has = (sel: string): Promise<boolean> => win.webContents.executeJavaScript(`!!document.querySelector(${JSON.stringify(sel)})`).catch(() => false);
    const closeModal = async () => {
      for (let i = 0; i < 3 && (await has('.wk-modal-backdrop')); i++) {
        await run('__qa.esc()');
        await wait(250);
      }
    };

    // Each workspace section, and the dialogs its buttons open (in the current theme).
    const DIALOGS: Record<string, [string, string][]> = {
      business: [
        ['Clients', 'row'], ['Clients', 'New client'], ['Projects', 'row-card'], ['Projects', 'New project'], ['Tasks', 'task'],
        ['Time', 'Add time'], ['Time', 'Bill time…'], ['Proposals', 'New proposal'], ['Invoices', 'row'], ['Invoices', 'New invoice'],
      ],
      developer: [['API Playground', 'Manage'], ['API Playground', 'Save'], ['Localhost', 'Add site']],
      ai: [['Ask', 'API key']],
      passwords: [['Passwords', 'Add']],
    };
    const workspaces = async (theme: string) => {
      for (const ws of ['business', 'developer', 'ai', 'passwords']) {
        await shoot(`${theme}-${ws}-0`, `closePanels(); openWorkspace('${ws}'); setTimeout(() => document.querySelectorAll('.wk-host:not([hidden]) .wk-rail-item')[0]?.click(), 300)`, 1300);
        const count = await win.webContents.executeJavaScript(`document.querySelectorAll('.wk-host:not([hidden]) .wk-rail-item').length`);
        for (let i = 1; i < count; i++) await shoot(`${theme}-${ws}-${i}`, `document.querySelectorAll('.wk-host:not([hidden]) .wk-rail-item')[${i}].click(); document.querySelector('.wk-host:not([hidden]) .wk-main').scrollTop = 0`);
        for (const [section, button] of DIALOGS[ws]) {
          await run(`__qa.rail(${JSON.stringify(section)})`);
          await wait(400);
          const open =
            button === 'row' ? '__qa.row()'
            : button === 'row-card' ? "document.querySelector('.wk-host:not([hidden]) .biz-project')?.click()"
            : button === 'task' ? "document.querySelector('.wk-host:not([hidden]) .biz-task-title')?.closest('button, td')?.click(); document.querySelector('.wk-host:not([hidden]) .biz-plain')?.click()"
            : `__qa.btn(${JSON.stringify(button)}, document.querySelector('.wk-host:not([hidden])'))`;
          const slug = `${section}-${button}`.toLowerCase().replace(/[^a-z]+/g, '-').replace(/-+$/, '');
          await shoot(`${theme}-${ws}-dialog-${slug}`, open);
          await closeModal();
        }
        await run(`document.querySelectorAll('.wk-host:not([hidden]) .wk-rail-item')[0].click()`);
      }
      await run('closeWorkspace()');
    };

    // The browser itself, in the current theme.
    const browserScreens = async (theme: string) => {
      await shoot(`${theme}-start`, "closeWorkspace(); closePanels(); createTab(); document.getElementById('start-page').scrollTop = 0");
      await shoot(`${theme}-start-scrolled`, "document.getElementById('start-page').scrollTop = 9999");
      await shoot(`${theme}-palette`, "openPalette(); const i = document.getElementById('palette-input'); i.value = 'exam'; i.dispatchEvent(new Event('input'))");
      await shoot(`${theme}-palette-empty`, "const i = document.getElementById('palette-input'); i.value = ''; i.dispatchEvent(new Event('input'))");
      await run('closePalette()');
      await shoot(`${theme}-page`, 'createTab({ url: window.__fakeApi + "/article" })', 2500);
      for (const p of ['settings', 'history', 'bookmarks', 'downloads', 'notes']) await shoot(`${theme}-panel-${p}`, `openPanel('${p}')`, 600);
      // Downloads with one in progress and one paused (slow downloads from the local server).
      await shoot(`${theme}-panel-downloads-active`, "openPanel('downloads'); loadInTab(activeTab(), window.__fakeApi + '/slow.bin?every=900&p=' + Date.now()); setTimeout(() => loadInTab(activeTab(), window.__fakeApi + '/slow.bin?every=700&q=' + Date.now()), 300); setTimeout(() => { const d = [...state.downloads.values()].find((x) => x.state === 'progressing'); if (d) window.jape.downloadAction(d.id, 'pause'); }, 1500)", 3500);
      await shoot(`${theme}-panel-settings-mid`, "openPanel('settings'); document.querySelector('.panel[data-name=settings] .panel-body').scrollTop = 520", 600);
      await shoot(`${theme}-panel-settings-bottom`, "document.querySelector('.panel[data-name=settings] .panel-body').scrollTop = 9999", 400);
      await run('closePanels()');
      await shoot(`${theme}-tools-menu`, 'toggleToolsMenu()', 500);
      await run('closeToolsMenu()');
      await shoot(`${theme}-identity-menu`, 'toggleIdentityMenu()', 500);
      await run('closeIdentityMenu()');
      // Spaces: the switcher with three spaces (one linked to an identity), and the space editor.
      await run("state.spaces.length < 2 && createSpace({ name: 'Side project', color: 'purple' }).then(() => createSpace({ name: 'Client work', color: 'teal', identity: 'smokeid01' }))");
      await wait(600);
      await shoot(`${theme}-spaces`, "switchSpace(state.spaces.find((x) => x.name === 'Client work').id); createTab({ url: window.__fakeApi + '/article?space' })", 1800);
      await shoot(`${theme}-space-identity-menu`, 'toggleIdentityMenu()', 500);
      await run('closeIdentityMenu()');
      await shoot(`${theme}-space-editor`, 'openSpaceEditor(currentSpace())', 500);
      await run("closeSpaceEditor(); switchSpace('default')");
      await shoot(`${theme}-find`, 'openFind(); document.getElementById("find-input").value = "deep"', 500);
      await run('closeFind()');
      await shoot(`${theme}-error`, "createTab({ url: 'http://127.0.0.1:9/nothing-here' })", 2500);
      await shoot(`${theme}-identity-tab`, "createTab({ url: window.__fakeApi + '/article?client', identity: 'smokeid01' })", 1800);
      await shoot(`${theme}-private-start`, 'createTab({ private: true })');
      await shoot(`${theme}-private-tab`, "createTab({ url: window.__fakeApi + '/article?private', private: true })", 1800);
      await shoot(`${theme}-split`, "enterSplit(state.tabs.find((t) => t.url && t.url.endsWith('?client')), state.tabs.find((t) => t.url && t.url.endsWith('?private')))", 1200);
      await run('exitSplit()');
      await shoot(`${theme}-focus-mode`, "createTab({ url: window.__fakeApi + '/article?focus' }); setTimeout(() => toggleFocusMode(), 1200)", 2000);
      await run('toggleFocusMode()');
      await shoot(`${theme}-sidebar-collapsed`, 'setSidebarCollapsed(true)', 600);
      await run('setSidebarCollapsed(false)');
      // Tools.
      await shoot(`${theme}-peek`, "window.japeTools.open('peek', { url: window.__fakeApi + '/article?peek', partition: 'persist:jape' })", 1500);
      await run('__qa.esc()');
      await shoot(`${theme}-reader`, "window.japeTools.open('reader')", 2500);
      await run('__qa.esc()');
      await shoot(`${theme}-screenshot`, "window.japeTools.open('screenshot', { mode: 'visible' })", 2500);
      await run('__qa.esc()');
      await wait(300);
      await shoot(`${theme}-focus-modal`, "window.japeTools.open('focus')", 1000);
      await closeModal();
      await run("window.japeApi.invoke('focus:start', 25, ['youtube.com', 'reddit.com', 'x.com'])");
      await shoot(`${theme}-focus-pill`, '0', 1000);
      await shoot(`${theme}-focus-running`, "window.japeTools.open('focus')", 1000);
      await closeModal();
      await run("window.japeApi.invoke('focus:end')");
      await shoot(`${theme}-panels`, "window.japeTools.open('panels'); setTimeout(() => document.querySelector('.wp-strip-item:not(.add)')?.click(), 400)", 1500);
      await shoot(`${theme}-panels-add`, "document.querySelector('.wp-strip-item.add')?.click()", 900);
      await run("window.japeTools.open('panels')");
    };

    // First-run setup, every step.
    for (const from of ['welcome', 'account', 'look', 'prefs', 'done']) await shoot(`dark-setup-${from}`, `showWelcome({ from: '${from}' })`, 700);
    await run("document.getElementById('welcome').hidden = true; document.body.classList.remove('signed-out')");
    await browserScreens('dark');
    await workspaces('dark');
    await run("setSetting({ theme: 'light' })");
    await wait(400);
    for (const from of ['welcome', 'look', 'done']) await shoot(`light-setup-${from}`, `showWelcome({ from: '${from}' })`, 700);
    await run("document.getElementById('welcome').hidden = true; document.body.classList.remove('signed-out')");
    await browserScreens('light');
    await workspaces('light');
    await run("setSetting({ theme: 'dark' })");
    // The invoice PDF, rendered exactly as Export PDF does (without the save dialog).
    const id = await win.webContents.executeJavaScript('window.__smokeInvoiceId');
    if (id) {
      const { renderInvoiceHtml } = await import('../business/invoice-html');
      const { htmlToPdf } = await import('../business/invoice-pdf');
      const get = (ch: string, ...a: unknown[]) => win.webContents.executeJavaScript(`window.japeApi.invoke(${JSON.stringify(ch)}, ...${JSON.stringify(a)})`);
      const invoice = await get('biz:getInvoice', id);
      const client = await get('biz:getClient', invoice.clientId);
      const company = await get('biz:getCompany');
      const html = renderInvoiceHtml({ invoice, client: client.client ?? client, project: null, company });
      fs.writeFileSync(path.join(shotsDir, 'invoice.pdf'), await htmlToPdf(html));
    }
  }

  errors.push(...(await passwordFlow(win, fake.url)));
  fake.close();
  const sent = fake.requests.find((r) => r.body.model); // the AI call (page loads hit this server too)
  if (!sent) errors.push('AI request never reached the API');
  else {
    if (sent.body.model !== 'claude-opus-5-5') errors.push(`AI used model ${sent.body.model}`);
    if (sent.body.fallbacks !== 'default' || !String(sent.headers['anthropic-beta']).includes('server-side-fallback-2026-07-01')) errors.push('AI refusal fallback not enabled');
    // SDK 1.x sends the API key as a Bearer token.
    const key = process.env.ANTHROPIC_API_KEY;
    if (sent.headers.authorization !== `Bearer ${key}` && sent.headers['x-api-key'] !== key) errors.push('AI key not sent');
  }
  {
      // Layout audit: buttons, dropdowns and chips whose text doesn't fit their box, on every screen.
      if (process.env.JAPE_SMOKE_AUDIT) {
        const AUDIT = String.raw`(() => {
          const ctx = document.createElement('canvas').getContext('2d');
          const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && !el.closest('[hidden]'); };
          const name = (el) => (el.id ? '#' + el.id : '') + '.' + [...el.classList].join('.') + ' "' + (el.innerText || el.value || '').trim().slice(0, 30) + '"';
          const out = [];
        // Cards, panels and dialogs whose content sticks out past their edge.
        for (const el of document.querySelectorAll('.info-card, .wk-card, .panel-body, .wk-modal-body, .private-facts section, .wk-stat, .identity-menu')) {
          if (!visible(el) || ['auto', 'scroll'].includes(getComputedStyle(el).overflowX)) continue;
          if (el.scrollWidth > el.clientWidth + 1) out.push('content spills out of ' + name(el) + ' ' + el.scrollWidth + '>' + el.clientWidth);
        }
          for (const el of document.querySelectorAll('button, .chip, .wk-badge, .nav-item, kbd, a.wk-btn')) {
            if (!visible(el) || el.closest('.tab, .ellipsis') || getComputedStyle(el).textOverflow === 'ellipsis') continue;
            if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 2) out.push('overflow ' + name(el) + ' ' + el.scrollWidth + '>' + el.clientWidth);
          }
          for (const el of document.querySelectorAll('select')) {
            if (!visible(el)) continue;
            const cs = getComputedStyle(el);
            ctx.font = cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily;
            const text = el.selectedOptions[0]?.text ?? '';
            // A custom arrow sits inside the right padding; a native one needs ~18px more.
          const arrow = cs.appearance === 'none' ? 0 : 18;
          const room = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - arrow;
            if (ctx.measureText(text).width > room) out.push('select cut off ' + name(el) + ' "' + text + '"');
          }
          return out;
        })()`;
        win.setSize(1180, 760);
      await seedLongData(win);
      const screens: [string, string][] = [
          ['start', "closeWorkspace(); closePanels(); showHome()"],
          ['settings', "openPanel('settings')"],
          ['settings-bottom', "document.querySelector('.panel[data-name=settings] .panel-body').scrollTop = 9999"],
          ['history', "openPanel('history')"],
          ['bookmarks', "openPanel('bookmarks')"],
          ['downloads', "openPanel('downloads')"],
          ['notes', "openPanel('notes')"],
          ['identity-menu', "closePanels(); toggleIdentityMenu()"],
          ['spaces', "closeIdentityMenu(); state.spaces.length < 2 && createSpace({ name: 'A space with a rather long name', color: 'teal', identity: 'smokeid01' })"],
          ['space-editor', 'openSpaceEditor(currentSpace())'],
          ['space-identity-menu', 'closeSpaceEditor(); toggleIdentityMenu()'],
        ];
        for (const ws of ['business', 'developer', 'ai', 'passwords']) {
          screens.push([`${ws}-open`, `closeIdentityMenu(); openWorkspace('${ws}')`]);
        screens.push([ws, `document.querySelectorAll('.wk-host:not([hidden]) .wk-rail-item')[0]?.click()`]);
          for (let i = 1; i < 9; i++) screens.push([`${ws}-${i}`, `document.querySelectorAll('.wk-host:not([hidden]) .wk-rail-item')[${i}]?.click()`]);
        }
        for (const [screen, js] of screens) {
          step(`audit ${screen}`);
          const within = <T,>(p: Promise<T>, what: string) =>
            Promise.race([p, wait(8000).then(() => { throw new Error(`${what} did not finish`); })]);
          try {
            await within(win.webContents.executeJavaScript(`${js}; undefined`), 'opening the screen');
            await wait(500);
            for (const problem of await within(win.webContents.executeJavaScript(AUDIT), 'measuring')) console.log(`SMOKE AUDIT ${screen}: ${problem}`);
          } catch (err) {
            console.log(`SMOKE AUDIT ${screen}: STUCK — ${(err as Error).message}`);
            break;
          }
        }
        await win.webContents.executeJavaScript('closeWorkspace(); closePanels(); undefined');
      }

  }
  console.log(`SMOKE https warning: ${await win.webContents.executeJavaScript('window.__smokeHttpsWarning')}`);
  console.log(`SMOKE https upgrade: ${(await win.webContents.executeJavaScript('window.__smokeUpgraded')) ? 'http://example.com became https' : 'not confirmed (offline?)'}`);

  // Downloads: the discarded script left nothing behind; the kept one is saved and quarantined by macOS.
  {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const { execFileSync } = await import('node:child_process');
    const dir = app.getPath('downloads');
    const files = fs.readdirSync(dir).filter((f) => !f.startsWith('.'));
    const scripts = files.filter((f) => f.startsWith('install'));
    if (!files.includes('slow.bin') || !files.includes('slow (1).bin')) errors.push('paused/retried downloads not saved: ' + JSON.stringify(files));
    if (scripts.length !== 1 || scripts[0] !== 'install.sh') errors.push('downloads after Discard + Keep: ' + JSON.stringify(files));
    else if (process.platform === 'darwin') {
      let quarantine = '';
      try {
        quarantine = execFileSync('/usr/bin/xattr', ['-p', 'com.apple.quarantine', path.join(dir, 'install.sh')], { encoding: 'utf8' });
      } catch {
        // missing attribute
      }
      if (!quarantine.trim()) errors.push('kept download is not quarantined');
    }
  }
  const failures = [...result.fail, ...errors];
  console.log(`SMOKE web page: ${result.page ? `loaded "${result.page}"` : 'not loaded (offline?)'}`);
  for (const f of failures) console.log(`SMOKE FAIL ${f}`);
  console.log(failures.length ? `SMOKE FAILED (${failures.length})` : 'SMOKE PASSED');
  return failures.length ? 1 : 0;
}
