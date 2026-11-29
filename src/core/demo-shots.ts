import { app, net, webContents, type BrowserWindow } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { HistoryStore } from '../history/history-store';
import type { SiteTimeStore } from '../history/site-time-store';

// JAPE_DEMO_SHOTS=<dir> launches the real app hidden, with a throwaway profile (set up in main.ts,
// exactly like JAPE_SMOKE), fills it with neutral demo data and saves marketing screenshots of each
// screen in light and dark (used by website/tools/build-images.py). It checks nothing: the smoke
// test does that. It never shows a window, never uses the password manager, and never touches the
// real profile. Pages in tabs are real public sites, so it needs the internet.

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (msg: string) => console.log(`DEMO ${msg}`);

const PAGES = {
  browser: 'https://en.wikipedia.org/wiki/Web_browser',
  typography: 'https://en.wikipedia.org/wiki/Typography',
  chromium: 'https://en.wikipedia.org/wiki/Chromium_(web_browser)',
  electron: 'https://github.com/electron/electron',
  mdnFlex: 'https://developer.mozilla.org/en-US/docs/Learn_web_development/Core/CSS_layout/Flexbox',
  mdnFetch: 'https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API',
  swiss: 'https://en.wikipedia.org/wiki/International_Typographic_Style',
};

// Recent history: real sites with their real page titles, minutes ago.
const HISTORY: [string, string, number][] = [
  ['https://github.com/electron/electron', 'GitHub - electron/electron: Build cross-platform desktop apps with JavaScript, HTML, and CSS', 4],
  ['https://www.figma.com/', 'Figma: The Collaborative Interface Design Tool', 12],
  ['https://linear.app/', 'Linear – Plan and build products', 26],
  ['https://docs.stripe.com/', 'Stripe Documentation', 41],
  ['https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API', 'Fetch API - Web APIs | MDN', 58],
  ['https://www.notion.com/', 'Notion – The all-in-one workspace', 75],
  ['https://www.theverge.com/', 'The Verge', 96],
  ['https://en.wikipedia.org/wiki/Web_browser', 'Web browser - Wikipedia', 130],
];
// Candidate icons per site, fetched once and stored as data: URLs so the start page never waits on them.
const FAVICONS: Record<string, string[]> = {
  'github.com': ['https://github.githubassets.com/favicons/favicon.png', 'https://github.com/favicon.ico'],
  'www.figma.com': ['https://static.figma.com/app/icon/1/favicon.png', 'https://www.figma.com/favicon.ico'],
  'linear.app': ['https://linear.app/favicon.ico', 'https://linear.app/static/favicon.png'],
  'docs.stripe.com': ['https://docs.stripe.com/favicon.ico', 'https://stripe.com/favicon.ico'],
  'developer.mozilla.org': ['https://developer.mozilla.org/favicon-48x48.png', 'https://developer.mozilla.org/favicon.ico'],
  'www.notion.com': ['https://www.notion.com/front-static/favicon.ico', 'https://www.notion.so/images/favicon.ico'],
  'www.theverge.com': ['https://www.theverge.com/static-assets/icons/favicon-32x32.png', 'https://www.theverge.com/favicon.ico'],
  'en.wikipedia.org': ['https://en.wikipedia.org/static/favicon/wikipedia.ico'],
};

async function iconDataUrl(host: string): Promise<string | null> {
  for (const url of FAVICONS[host] ?? []) {
    try {
      const res = await Promise.race([net.fetch(url), wait(8000).then(() => null)]);
      if (!res || !res.ok) continue;
      const type = (res.headers.get('content-type') || '').split(';')[0] || 'image/x-icon';
      if (!type.startsWith('image/')) continue;
      const data = Buffer.from(await res.arrayBuffer()).toString('base64');
      if (data.length < 19000) return `data:${type};base64,${data}`;
    } catch {
      // try the next one
    }
  }
  return null;
}
const BOOKMARKS: [string, string][] = [
  ['https://linear.app/', 'Linear'],
  ['https://www.figma.com/', 'Figma'],
  ['https://docs.stripe.com/', 'Stripe Documentation'],
  ['https://developer.mozilla.org/', 'MDN Web Docs'],
];
// Site Time today, in seconds.
const SITE_TIME: [string, number][] = [
  ['github.com', 4320],
  ['www.figma.com', 2880],
  ['developer.mozilla.org', 2160],
  ['linear.app', 1320],
  ['en.wikipedia.org', 780],
];

// Large public files, so the downloads panel has something in progress (cancelled afterwards).
const BIG_DOWNLOADS = [
  'https://nodejs.org/dist/v22.11.0/node-v22.11.0.tar.gz',
  'https://github.com/electron/electron/releases/download/v33.2.0/electron-v33.2.0-linux-x64.zip',
];
const SMALL_DOWNLOADS = ['https://www.rfc-editor.org/rfc/rfc9110.pdf', 'https://www.rfc-editor.org/rfc/rfc9113.pdf'];

const DEMO_DATA = String.raw`(async () => {
  const api = (ch, ...a) => window.japeApi.invoke(ch, ...a);
  const today = new Date();
  const iso = (d) => d.toISOString().slice(0, 10);
  const daysAgo = (n) => { const d = new Date(today); d.setDate(d.getDate() - n); return iso(d); };
  const inDays = (n) => daysAgo(-n);

  // Identities and spaces.
  state.identities = await window.jape.saveIdentity({ id: 'workdemo01', name: 'Work', color: 'blue' });
  state.identities = await window.jape.saveIdentity({ id: 'acmedemo01', name: 'Acme', color: 'green' });
  await createSpace({ name: 'Work', color: 'blue', identity: 'workdemo01' });
  await createSpace({ name: 'Client · Acme', color: 'teal', identity: 'acmedemo01' });

  // Web panels and focus defaults.
  await api('panels:add', { name: 'MDN', url: 'https://developer.mozilla.org/' }).catch(() => {});

  // Business: a fictional studio and fictional clients.
  await api('biz:setCompany', { name: 'Northwind Studio', email: 'hello@northwind.example', address: '14 Harbour Lane\nBristol BS1 4QA', invoicePrefix: 'INV-', proposalPrefix: 'QUO-', defaultCurrency: 'USD', defaultHourlyRate: 9500, paymentTermsDays: 14, paymentTerms: 'Bank transfer within 14 days.' });
  const acme = await api('biz:saveClient', { name: 'Maya Chen', company: 'Acme Co.', email: 'maya@acme.example', status: 'active' });
  const bright = await api('biz:saveClient', { name: 'Daniel Okafor', company: 'Brightline Labs', email: 'daniel@brightline.example', status: 'active' });
  const harbor = await api('biz:saveClient', { name: 'Sofia Marques', company: 'Harbor & Pine', email: 'sofia@harborpine.example', status: 'lead', followUpDate: inDays(2) });
  const relaunch = await api('biz:saveProject', { name: 'Acme website relaunch', clientId: acme.id, status: 'active', color: '#2563eb', startDate: daysAgo(26), deadline: inDays(22), budget: 1200000, hourlyRate: 11000, description: 'New marketing site, CMS and design system.' });
  const brand = await api('biz:saveProject', { name: 'Brightline brand refresh', clientId: bright.id, status: 'active', color: '#8b5cf6', startDate: daysAgo(12), deadline: inDays(35), budget: 640000, description: 'Logo, type and colour system.' });
  const t1 = await api('biz:saveTask', { title: 'Homepage design review', projectId: relaunch.id, dueDate: inDays(1), priority: 'high' });
  await api('biz:saveTask', { title: 'Design tokens for the CMS', projectId: relaunch.id, dueDate: inDays(4), priority: 'normal' });
  await api('biz:saveTask', { title: 'Logo directions, round 2', projectId: brand.id, dueDate: inDays(3), priority: 'normal' });
  await api('biz:saveTask', { title: 'Send proposal to Harbor & Pine', dueDate: inDays(2), priority: 'normal' });
  // Today's entries end before now (rounded down to 15 minutes), so the running timer doesn't overlap them.
  const clock = (mins) => String(Math.floor(mins / 60)).padStart(2, '0') + ':' + String(mins % 60).padStart(2, '0');
  const nowMins = Math.floor((today.getHours() * 60 + today.getMinutes()) / 15) * 15;
  const todays = nowMins >= 6 * 60 ? [
    [relaunch.id, 'Homepage layout and components', 0, clock(nowMins - 300), clock(nowMins - 135)],
    [brand.id, 'Logo sketches', 0, clock(nowMins - 120), clock(nowMins - 30)],
  ] : [];
  const entries = [
    ...todays,
    [relaunch.id, 'CMS content model', 1, '10:00', '13:00'],
    [relaunch.id, 'Client call: navigation', 2, '15:00', '15:45'],
    [brand.id, 'Moodboard and type pairing', 3, '09:00', '11:30'],
    [relaunch.id, 'Responsive templates', 4, '14:00', '17:30'],
  ];
  for (const [projectId, description, ago, startTime, endTime] of entries) {
    await api('biz:saveTimeEntry', { projectId, description, date: daysAgo(ago), startTime, endTime, billable: true }).catch(() => {});
  }
  const inv1 = await api('biz:saveInvoice', {
    clientId: acme.id, projectId: relaunch.id, issueDate: daysAgo(9), dueDate: inDays(5), currency: 'USD', discountType: 'none', discountValue: 0,
    items: [{ description: 'Website relaunch: discovery and wireframes', quantity: 1, unitPrice: 320000, taxRate: 0 }, { description: 'Design system setup', quantity: 1, unitPrice: 180000, taxRate: 0 }],
    notes: 'Thank you!',
  });
  await api('biz:setInvoiceStatus', inv1.id, 'sent', daysAgo(9)).catch(() => {});
  const inv2 = await api('biz:saveInvoice', {
    clientId: bright.id, projectId: brand.id, issueDate: daysAgo(20), dueDate: daysAgo(6), currency: 'USD', discountType: 'none', discountValue: 0,
    items: [{ description: 'Brand workshop', quantity: 1, unitPrice: 150000, taxRate: 0 }],
    notes: 'Thank you!',
  });
  await api('biz:setInvoiceStatus', inv2.id, 'sent', daysAgo(20)).catch(() => {});
  await api('biz:setInvoiceStatus', inv2.id, 'paid', daysAgo(8)).catch(() => {});
  const quo = await api('biz:saveProposal', {
    clientId: harbor.id, title: 'Brand and website refresh', issueDate: daysAgo(1), validUntil: inDays(29), currency: 'USD', discountType: 'none', discountValue: 0,
    sections: [{ heading: 'Introduction', body: 'A refreshed identity and a faster, easier-to-edit website.' }, { heading: 'Scope', body: 'Brand workshop, logo, type and colour system, and a 6-page website.' }],
    items: [{ description: 'Brand identity', quantity: 1, unitPrice: 450000, taxRate: 0 }, { description: 'Website design and build', quantity: 1, unitPrice: 780000, taxRate: 0 }],
  }).catch((e) => ({ error: e.message }));
  if (quo && quo.id) await api('biz:setProposalStatus', quo.id, 'sent', daysAgo(1)).catch(() => {});
  await api('biz:startTimer', { projectId: relaunch.id, taskId: t1.id, description: 'Homepage design review' }).catch(() => {});
  return 'ok';
})()`;

export async function runDemoShots(win: BrowserWindow, dir: string, deps: { history: HistoryStore; siteTime: SiteTimeStore }): Promise<number> {
  setTimeout(() => {
    console.log('DEMO FAILED (timed out)');
    app.exit(1);
  }, 1_200_000).unref();
  fs.mkdirSync(dir, { recursive: true });
  // The AI Assistant shows its tasks only once a key exists. A placeholder from the environment is
  // never saved (so no Keychain) and nothing is sent: the demo never presses Run.
  process.env.ANTHROPIC_API_KEY ??= 'sk-ant-demo-placeholder-not-a-real-key';
  if (process.env.JAPE_DEMO_VERBOSE) {
    app.on('web-contents-created', (_e, w) => {
      if (w.getType() !== 'webview') return;
      w.on('did-start-navigation', (d) => d.isMainFrame && log(`wv${w.id} start ${d.url}`));
      w.on('did-finish-load', () => log(`wv${w.id} loaded ${w.getURL()}`));
      w.on('did-fail-load', (_e2, code, desc, url, main) => main && log(`wv${w.id} fail ${code} ${desc} ${url}`));
      w.on('render-process-gone', (_e2, d) => log(`wv${w.id} gone ${d.reason}`));
    });
  }
  // Wikipedia's fundraising/campaign banners change by visitor location; close them, as a reader would.
  app.on('web-contents-created', (_e, w) => {
    if (w.getType() !== 'webview') return;
    w.on('dom-ready', () => {
      if (w.getURL().includes('wikipedia.org')) w.insertCSS('#siteNotice, #centralNotice, .cn-banner { display: none !important; }').catch(() => {});
    });
  });
  const wc = win.webContents;
  if (wc.isLoading()) await new Promise<void>((r) => wc.once('did-finish-load', () => r()));
  await wait(1500);
  win.setSize(1440, 900);

  const run = (js: string) => wc.executeJavaScript(`${js}; undefined`).catch((err: Error) => log(`js failed: ${err.message} :: ${js.slice(0, 80)}`));
  const shoot = async (name: string, js: string, settle = 1000) => {
    log(`shot ${name}`);
    if (js) await Promise.race([run(`{ ${js} }`), wait(8000)]);
    await wait(settle);
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        fs.writeFileSync(path.join(dir, `${name}.png`), (await wc.capturePage()).toPNG());
        return;
      } catch (err) {
        log(`capture ${name} retry: ${(err as Error).message}`);
        await wait(700);
      }
    }
  };
  const waitForTabs = async (ms: number) => {
    const start = Date.now();
    while (Date.now() - start < ms) {
      const pending = await wc.executeJavaScript('state.tabs.filter((t) => t.url && !t.private && (t.loading || !t.title)).length').catch(() => 0);
      if (!pending) return true;
      await wait(1000);
    }
    return false;
  };

  // Profile "Alex", no setup wizard.
  await run(`(async () => {
    const r = await window.jape.signIn('alex@example.com');
    setProfile({ ...(r.profile || { email: 'alex@example.com' }), name: 'Alex', picture: null });
    document.getElementById('welcome').hidden = true;
    document.body.classList.remove('signed-out');
    await setSetting({ theme: 'light', accent: 'ocean' });
  })()`);
  await wait(500);

  // History (with times), Site Time and bookmarks.
  const icons: Record<string, string | null> = {};
  for (const host of Object.keys(FAVICONS)) icons[host] = await iconDataUrl(host);
  log(`icons: ${Object.entries(icons).map(([h, v]) => `${h}=${v ? 'ok' : 'none'}`).join(' ')}`);
  const now = Date.now();
  for (const [url, title, minsAgo] of [...HISTORY].reverse()) {
    deps.history.visit({ url, title, favicon: icons[new URL(url).host] ?? null }, now - minsAgo * 60_000);
  }
  for (const [host, secs] of SITE_TIME) for (let left = secs; left > 0; left -= 30) deps.siteTime.tick(host, Math.min(30, left));
  for (const [url, title] of BOOKMARKS) await run(`window.jape.addBookmark(${JSON.stringify({ url, title, favicon: icons[new URL(url).host] ?? null })})`);
  await run(`window.japeBrowser.reloadData(); state.siteTimeToday = ${JSON.stringify(deps.siteTime.today())}`);

  log('seeding');
  const seeded = await wc.executeJavaScript(DEMO_DATA).catch((err: Error) => `seed failed: ${err.message}`);
  log(`seed: ${seeded}`);

  // Tabs: Personal, Work and Client · Acme.
  await run(`(() => {
    const ids = Object.fromEntries(state.spaces.map((s) => [s.name, s.id]));
    switchSpace(ids['Client · Acme']);
    createTab({ url: ${JSON.stringify(PAGES.swiss)} });
    createTab({ url: ${JSON.stringify(PAGES.typography)} });
    switchSpace(ids['Work']);
    createTab({ url: ${JSON.stringify(PAGES.mdnFetch)} });
    createTab({ url: ${JSON.stringify(PAGES.electron)} });
    createTab({ url: ${JSON.stringify(PAGES.mdnFlex)} });
    switchSpace('default');
    createTab({ url: ${JSON.stringify(PAGES.chromium)} });
    createTab({ url: ${JSON.stringify(PAGES.browser)} });
  })()`);
  if (!(await waitForTabs(120_000))) {
    log('some tabs still loading; reloading them');
    await run('for (const t of state.tabs) if (t.url && (t.loading || !t.title)) loadInTab(t, t.url)');
    await waitForTabs(90_000);
  }
  log('tabs: ' + JSON.stringify(await wc.executeJavaScript('state.tabs.map((t) => [t.title, t.loading])').catch(() => null)));
  await wait(2000);
  // Close the empty tab each space started with.
  await run(`for (const t of [...state.tabs]) if (!t.url && state.tabs.length > 1) closeTab(t.id)`);

  const page = () => webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes('wikipedia.org/wiki/Web_browser'));
  const download = (url: string) => {
    const w = page();
    if (w) w.downloadURL(url);
    else log('no page to download from');
  };
  const startDownloads = async () => {
    for (const url of SMALL_DOWNLOADS) download(url);
    await wait(2500);
    for (const url of BIG_DOWNLOADS) {
      download(url);
      await wait(400);
    }
    await wait(2500);
    await run(`(() => { const d = [...state.downloads.values()].filter((x) => x.state === 'progressing'); if (d[1]) window.jape.downloadAction(d[1].id, 'pause'); })()`);
    await wait(1200);
  };
  const cancelDownloads = () => run(`for (const d of state.downloads.values()) if (d.state === 'progressing' || d.paused) window.jape.downloadAction(d.id, 'cancel')`);

  const qa = String.raw`window.__qa = {
    label: (el) => (el.textContent || '').trim().replace(/\s+/g, ' '),
    rail(label) {
      const b = [...document.querySelectorAll('.wk-host:not([hidden]) .wk-rail-item')].find((x) => this.label(x).startsWith(label));
      if (b) b.click();
      return !!b;
    },
    btn(text, scope = document) {
      const b = [...scope.querySelectorAll('button')].filter((x) => x.offsetParent).find((x) => this.label(x) === text);
      if (b) b.click();
      return !!b;
    },
    type(sel, value) {
      const el = document.querySelector(sel);
      if (!el) return false;
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    },
    esc() { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); },
  }`;
  await run(qa);

  const byUrl = (part: string) => `state.tabs.find((t) => t.url && t.url.includes(${JSON.stringify(part)}))`;

  for (const theme of ['light', 'dark'] as const) {
    await run(`setSetting({ theme: '${theme}' })`);
    await wait(800);
    await run("closeWorkspace(); closePanels(); switchSpace('default')");
    await wait(400);

    // Start page (hero).
    await shoot(`${theme}-start`, "for (const t of [...state.tabs]) if (!t.url && !t.private && state.tabs.length > 1) closeTab(t.id); createTab(); document.getElementById('start-page').scrollTop = 0", 2500);
    await shoot(`${theme}-palette`, "openPalette(); const i = document.getElementById('palette-input'); i.value = 'wiki'; i.dispatchEvent(new Event('input'))", 800);
    await run('closePalette()');
    await run(`activateTab(${byUrl('Web_browser')}.id)`);
    await wait(600);
    await shoot(`${theme}-panel-settings-mid`, "openPanel('settings'); document.querySelector('.panel[data-name=settings] .panel-body').scrollTop = 520", 800);
    await run('closePanels()');
    if (theme === 'light') await startDownloads();
    else {
      await cancelDownloads();
      await wait(800);
      await startDownloads();
    }
    await shoot(`${theme}-panel-downloads-active`, "openPanel('downloads')", 800);
    await cancelDownloads();
    await run('closePanels()');
    await shoot(`${theme}-tools-menu`, 'toggleToolsMenu()', 600);
    await run('closeToolsMenu()');
    await shoot(`${theme}-identity-menu`, 'toggleIdentityMenu()', 600);
    await run('closeIdentityMenu()');

    // Work space with its editor open.
    await run("switchSpace(state.spaces.find((s) => s.name === 'Work').id)");
    await wait(500);
    await run(`activateTab(${byUrl('Flexbox')}.id)`);
    await wait(800);
    await shoot(`${theme}-space-editor`, 'openSpaceEditor(currentSpace())', 700);
    await run('closeSpaceEditor()');
    // Site information on GitHub.
    await run(`activateTab(${byUrl('github.com/electron')}.id)`);
    await wait(1200);
    await shoot(`${theme}-siteinfo`, "openTool('siteinfo')", 3000);
    await run('__qa.esc()');
    await wait(300);
    await shoot(`${theme}-performance`, "openTool('performance')", 2500);
    await run(`document.querySelector('[aria-label="Close performance"]')?.click()`);
    await wait(300);

    // Personal: split view, Peek, Reader, screenshot, focus, web panels.
    await run("switchSpace('default')");
    await wait(500);
    await shoot(`${theme}-split`, `enterSplit(${byUrl('Web_browser')}, ${byUrl('Chromium_(web_browser)')})`, 1500);
    await run('exitSplit()');
    await run(`activateTab(${byUrl('Web_browser')}.id)`);
    await wait(800);
    await shoot(`${theme}-peek`, `window.japeTools.open('peek', { url: ${JSON.stringify(PAGES.chromium)}, partition: 'persist:jape' })`, 7000);
    await run('__qa.esc()');
    await wait(400);
    await shoot(`${theme}-reader`, "window.japeTools.open('reader')", 3000);
    await run('__qa.esc()');
    await wait(400);
    await shoot(`${theme}-screenshot`, "window.japeTools.open('screenshot', { mode: 'visible' })", 3000);
    await run('__qa.esc()');
    await wait(500);
    await shoot(`${theme}-focus-modal`, "window.japeTools.open('focus')", 1200);
    await run('__qa.esc()');
    await wait(400);
    await run("window.japeTools.open('panels')");
    await wait(1500);
    await shoot(`${theme}-panels-add`, "document.querySelector('.wp-strip-item.add')?.click()", 1200);
    await run('__qa.esc()');
    await run("window.japeTools.open('panels')"); // toggles the drawer closed
    await wait(500);
    await shoot(`${theme}-private-start`, 'createTab({ private: true })', 1200);
    await run('closeTab(activeTab().id)');
    await wait(500);

    // Workspaces.
    await shoot(`${theme}-business-0`, "openWorkspace('business'); setTimeout(() => __qa.rail('Overview'), 300)", 1800);
    await shoot(`${theme}-business-4`, "__qa.rail('Time')", 1500);
    await shoot(`${theme}-developer-0`, `openWorkspace('developer'); setTimeout(() => { __qa.rail('API Playground'); setTimeout(() => { __qa.type('input[placeholder^="https://api.example.com"]', 'https://api.github.com/repos/electron/electron'); setTimeout(() => __qa.btn('Send'), 300); }, 400); }, 300)`, 5000);
    await shoot(`${theme}-developer-2`, "__qa.rail('Utilities')", 1500);
    await shoot(`${theme}-ai-2`, "openWorkspace('ai'); setTimeout(() => __qa.rail('Compare'), 300)", 1800);
    await run('closeWorkspace()');
    await wait(400);
  }
  await run("window.japeApi.invoke('biz:discardTimer')");
  log('done');
  return 0;
}
