// Renders the website in HIDDEN Electron windows and checks it. Never shows a window.
//
//   npx electron website/tools/shoot.cjs            screenshots + checks → $SHOTS_DIR (default: <tmp>/jape-site-shots)
//   npx electron website/tools/shoot.cjs --og       renders website/og.png (1200×630) from tools/og.html
//   SHOTS_ONLY=checks npx electron website/tools/shoot.cjs   checks only, no PNGs
//   SHOTS_MANIFEST=/path/to/downloads.json …                  serve that manifest instead (also clicks the
//                                                              hero download button; the download is cancelled)
//
// Serves website/ from a tiny local HTTP server, emulates sizes / colour scheme / reduced motion
// through the DevTools protocol, scrolls through each page and captures several positions.
// Prints a JSON report: console errors, failed or 404 requests, horizontal overflow, hidden content.

const { app, BrowserWindow } = require('electron');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const SITE = path.resolve(__dirname, '..');
const OUT = process.env.SHOTS_DIR || path.join(os.tmpdir(), 'jape-site-shots');
const OG = process.argv.includes('--og');
const CHECKS_ONLY = process.env.SHOTS_ONLY === 'checks';

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.dmg': 'application/octet-stream', '.exe': 'application/octet-stream', '.apk': 'application/vnd.android.package-archive' };

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (p.endsWith('/')) p += 'index.html';
      if (p === '/downloads/downloads.json' && process.env.SHOTS_MANIFEST) { // test another manifest
        res.writeHead(200, { 'content-type': 'application/json' });
        fs.createReadStream(process.env.SHOTS_MANIFEST).pipe(res);
        return;
      }
      const file = path.join(SITE, path.normalize(p));
      if (!file.startsWith(SITE) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'content-type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` }));
  });
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const debug = (...a) => { if (process.env.SHOTS_DEBUG) console.log('[debug]', ...a); };

const VIEWPORTS = {
  phone: { width: 390, height: 844, mobile: true, dpr: 2, ua: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36' },
  small: { width: 360, height: 740, mobile: true, dpr: 2, ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' },
  tablet: { width: 820, height: 1180, mobile: true, dpr: 2, ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15' },
  laptop: { width: 1440, height: 900, mobile: false, dpr: 1, ua: null },
};

async function open(base, page, vp, { scheme = 'light', reduce = false, js = true } = {}) {
  const win = new BrowserWindow({
    show: false, width: vp.width, height: vp.height, useContentSize: true,
    webPreferences: { javascript: js, backgroundThrottling: false, offscreen: false },
  });
  const wc = win.webContents;
  const log = { console: [], failed: [] };
  wc.on('console-message', (e) => {
    const level = e.level ?? e.params?.level;
    const message = e.message ?? e.params?.message;
    if (/Electron Security Warning/.test(message)) return; // Electron's dev-only notice about its own windows
    if (level === 'error' || level === 3 || level === 'warning' || level === 2) log.console.push(`${level}: ${message}`);
  });
  wc.session.webRequest.onCompleted((d) => { if (d.statusCode >= 400) log.failed.push(`${d.statusCode} ${d.url.replace(base, '')}`); });
  wc.session.webRequest.onErrorOccurred((d) => { if (!/ERR_ABORTED/.test(d.error)) log.failed.push(`${d.error} ${d.url.replace(base, '')}`); });
  if (vp.ua) wc.setUserAgent(vp.ua);
  await wc.loadURL('data:text/html,').catch(() => {});
  wc.debugger.attach('1.3');
  const cdp = (m, p) => wc.debugger.sendCommand(m, p);
  await cdp('Emulation.setDeviceMetricsOverride', { width: vp.width, height: vp.height, deviceScaleFactor: vp.dpr, mobile: vp.mobile });
  await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }, { name: 'prefers-reduced-motion', value: reduce ? 'reduce' : 'no-preference' }] });
  if (vp.mobile) await cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await wc.loadURL(`${base}/${page}`);
  await wait(900);
  return { win, wc, log, cdp };
}

const evalJs = (wc, code) => wc.executeJavaScript(code, true);

async function settleImages(wc) {
  await evalJs(wc, `new Promise((res) => {
    const imgs = [...document.images].filter((i) => { const r = i.getBoundingClientRect(); return r.bottom > -50 && r.top < innerHeight + 50 && r.width > 0; });
    let left = imgs.filter((i) => !i.complete).length;
    if (!left) return res();
    imgs.forEach((i) => { if (!i.complete) { i.addEventListener('load', () => --left || res()); i.addEventListener('error', () => --left || res()); } });
    setTimeout(res, 4000);
  })`);
}

async function scrollTo(wc, expr) {
  await evalJs(wc, `document.documentElement.style.scrollBehavior = 'auto'; (() => { const y = (${expr}); window.scrollTo(0, Math.max(0, y)); })(); 0`);
  await wait(250);
  await settleImages(wc);
  await wait(1100);
}

async function checks(wc) {
  return evalJs(wc, `(() => {
    const de = document.documentElement;
    const cw = de.clientWidth;
    const over = [];
    for (const el of document.querySelectorAll('body *')) {
      const cs = getComputedStyle(el);
      if (cs.position === 'fixed' || el.closest('[hidden], .visually-hidden, .tabs, .table-wrap, pre, .float')) continue;
      const r = el.getBoundingClientRect();
      if (r.width && (r.right > cw + 1 || r.left < -1)) over.push((el.id ? '#' + el.id : el.tagName.toLowerCase() + '.' + [...el.classList].join('.')) + ' ' + Math.round(r.left) + '→' + Math.round(r.right));
      if (over.length > 8) break;
    }
    const hiddenReveals = [...document.querySelectorAll('.reveal')].filter((el) => parseFloat(getComputedStyle(el).opacity) < 0.99).length;
    const smallTargets = [...document.querySelectorAll('a, button, summary')].filter((el) => {
      const r = el.getBoundingClientRect();
      if (!r.width || el.closest('.prose p, .prose li, .prose td, .acc-body, footer p, .hero-meta, .notice, .install-sheet .more, .card p, .section-lede, .chip, .file-meta, .skip-link, .toc')) return false;
      return r.height < 40;
    }).map((el) => (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 30));
    return { scrollWidth: de.scrollWidth, clientWidth: cw, overflow: over, hiddenReveals, smallTargets: smallTargets.slice(0, 10), primary: [...document.querySelectorAll('[data-dl="primary"] .dl-label')].map((e) => e.textContent), meta: document.querySelector('[data-dl="meta"]')?.textContent || '' };
  })()`);
}

async function capture(win, file) {
  if (CHECKS_ONLY) return;
  const img = await win.webContents.capturePage();
  fs.writeFileSync(file, img.toPNG());
}

const HOME_STOPS = [
  ['top', '0'],
  ['hero-scrolled', 'innerHeight * 0.75'],
  ['principles', 'document.querySelector(".principles").getBoundingClientRect().top + scrollY - 120'],
  ['features', 'document.querySelector("#features").offsetTop'],
  ['step3', 'document.querySelectorAll("[data-step]")[2].getBoundingClientRect().top + scrollY - innerHeight * 0.3'],
  ['step6', 'document.querySelectorAll("[data-step]")[5].getBoundingClientRect().top + scrollY - innerHeight * 0.3'],
  ['privacy', 'document.querySelector("#privacy").offsetTop'],
  ['privacy-2', 'document.querySelector("#privacy").offsetTop + innerHeight * 0.9'],
  ['privacy-3', 'document.querySelector("#privacy").offsetTop + innerHeight * 1.8'],
  ['tools', 'document.querySelector("#tools").offsetTop'],
  ['tools-2', 'document.querySelector("#tools").offsetTop + innerHeight * 0.9'],
  ['tools-3', 'document.querySelector("#tools").offsetTop + innerHeight * 1.8'],
  ['workspaces', 'document.querySelector("#workspaces").offsetTop'],
  ['workspaces-2', 'document.querySelector("#workspaces").offsetTop + innerHeight * 0.8'],
  ['android', 'document.querySelector("#android").offsetTop'],
  ['cta', 'document.querySelector("#get").offsetTop'],
  ['footer', 'document.documentElement.scrollHeight'],
];
const PAGE_STOPS = [['top', '0'], ['mid', 'innerHeight * 0.85'], ['mid2', 'innerHeight * 1.7'], ['bottom', 'document.documentElement.scrollHeight']];

async function renderOg(base) {
  const win = new BrowserWindow({ show: false, width: 1200, height: 630, useContentSize: true, webPreferences: { backgroundThrottling: false } });
  const wc = win.webContents;
  await wc.loadURL('data:text/html,').catch(() => {});
  wc.debugger.attach('1.3');
  await wc.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width: 1200, height: 630, deviceScaleFactor: 1, mobile: false });
  debug('og: loading');
  await wc.loadURL(`${base}/tools/og.html`);
  debug('og: loaded');
  await wait(800);
  await settleImages(wc);
  await wait(300);
  debug('og: capturing');
  const img = await wc.capturePage();
  const out = path.join(SITE, 'og.png');
  fs.writeFileSync(out, img.resize({ width: 1200, height: 630, quality: 'best' }).toPNG());
  console.log('wrote', out);
  win.destroy();
}

app.on('window-all-closed', () => {}); // keep running between windows; quit explicitly at the end
app.whenReady().then(async () => {
  if (app.dock) app.dock.hide();
  const { server, base } = await serve();
  try {
    if (OG) { await renderOg(base); return; }
    fs.mkdirSync(OUT, { recursive: true });
    const report = [];
    const only = process.env.SHOTS_VIEWPORTS ? process.env.SHOTS_VIEWPORTS.split(',') : ['phone', 'tablet', 'laptop'];
    const pages = process.env.SHOTS_PAGES ? process.env.SHOTS_PAGES.split(',') : ['index.html', 'download.html', 'privacy.html'];
    for (const vpName of only) {
      for (const scheme of ['light', 'dark']) {
        for (const page of pages) {
          const vp = VIEWPORTS[vpName];
          const { win, wc, log } = await open(base, page, vp, { scheme });
          const stops = page === 'index.html' ? HOME_STOPS : PAGE_STOPS;
          const name = page.replace('.html', '');
          let lastY = -1;
          for (const [label, expr] of stops) {
            await scrollTo(wc, expr);
            const y = await evalJs(wc, 'scrollY');
            if (y === lastY) continue; // page shorter than this stop
            lastY = y;
            await capture(win, path.join(OUT, `${name}-${vpName}-${scheme}-${label}.png`));
          }
          const c = await checks(wc);
          report.push({ page, vp: vpName, scheme, ...c, console: log.console, failed: log.failed });
          win.destroy();
        }
      }
    }
    // extra checks: 360 px overflow, reduced motion, JavaScript off
    for (const page of ['index.html', 'download.html', 'privacy.html']) {
      const { win, wc, log } = await open(base, page, VIEWPORTS.small, { scheme: 'light' });
      await scrollTo(wc, 'document.documentElement.scrollHeight / 2');
      report.push({ page, vp: 'small-360', ...(await checks(wc)), console: log.console, failed: log.failed });
      if (page === 'index.html') await capture(win, path.join(OUT, `index-small360-top.png`));
      win.destroy();
    }
    {
      const { win, wc, log } = await open(base, 'index.html', VIEWPORTS.laptop, { scheme: 'dark', reduce: true });
      await scrollTo(wc, 'document.querySelector("#privacy").offsetTop');
      const c = await checks(wc);
      await capture(win, path.join(OUT, 'index-laptop-dark-reduced-privacy.png'));
      report.push({ page: 'index.html', vp: 'laptop-reduced-motion', ...c, console: log.console, failed: log.failed });
      win.destroy();
    }
    {
      const { win, wc, log } = await open(base, 'index.html', VIEWPORTS.laptop, { scheme: 'light', js: false });
      await wait(300);
      await capture(win, path.join(OUT, 'index-laptop-nojs-top.png'));
      report.push({ page: 'index.html', vp: 'laptop-no-js', console: log.console, failed: log.failed });
      win.destroy();
    }
    if (process.env.SHOTS_MANIFEST) {
      for (const vpName of ['laptop', 'phone']) {
        const { win, wc, log } = await open(base, 'index.html', VIEWPORTS[vpName], { scheme: 'light' });
        wc.session.on('will-download', (e) => e.preventDefault());
        await evalJs(wc, 'document.querySelector("[data-dl=primary]").click(); 0');
        await wait(1200);
        await capture(win, path.join(OUT, `index-${vpName}-after-click.png`));
        report.push({ page: 'index.html', vp: `${vpName}-after-click`, ...(await checks(wc)), console: log.console, failed: log.failed });
        win.destroy();
      }
    }
    fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
    for (const r of report) {
      const problems = [];
      if (r.scrollWidth > r.clientWidth) problems.push(`horizontal overflow ${r.scrollWidth}>${r.clientWidth}`);
      if (r.overflow?.length) problems.push(`overflowing: ${r.overflow.join(', ')}`);
      if (r.console?.length) problems.push(`console: ${r.console.join(' | ')}`);
      if (r.failed?.length) problems.push(`requests: ${r.failed.join(', ')}`);
      if (r.vp === 'laptop-reduced-motion' && r.hiddenReveals) problems.push(`${r.hiddenReveals} reveal elements not visible with reduced motion`);
      if (r.smallTargets?.length && !String(r.vp).startsWith('laptop')) problems.push(`small tap targets: ${r.smallTargets.join(' / ')}`);
      console.log(`${r.page.padEnd(14)} ${String(r.vp).padEnd(22)} ${String(r.scheme || '').padEnd(5)} ${problems.length ? problems.join('; ') : 'ok'}${r.primary?.length ? `  [buttons: ${r.primary.join(' | ')}] ${r.meta}` : ''}`);
    }
    console.log('shots in', OUT);
  } catch (err) {
    console.error(err);
    process.exitCode = 1;
  } finally {
    server.close();
    app.quit();
  }
});
