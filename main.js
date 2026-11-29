/* Jape website — one small script for every page. No dependencies, no tracking, no cookies.
   Everything on the page is readable without it; this only adds download detection,
   the scroll effects' fallback, the sticky feature stage, tabs and the mobile menu. */
(() => {
  'use strict';

  /* =====================================================================
     ANDROID — edit when the Android lead confirms the release details.
     ===================================================================== */
  const ANDROID = {
    // A real screenshot shown in a phone frame instead of the feature card; null keeps the page's own
    // markup (the home page fans out three phones from assets/android/, made by build-images.py).
    screenshot: null,
    screenshotAlt: 'Jape for Android',
    // The APK listed in downloads.json is offered next to the Google Play badge. While this is null the
    // badge shows "Coming soon"; once the listing is live, set it to
    // 'https://play.google.com/store/apps/details?id=com.jape.browser'.
    playStoreUrl: null,
  };
  /* ===================== /ANDROID ===================== */

  const MANIFEST_URL = 'downloads/downloads.json';
  const DOWNLOAD_PAGE = 'download.html';

  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const root = document.documentElement;
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const supportsScrollTimeline = !!(window.CSS && CSS.supports && CSS.supports('animation-timeline: view()'));

  const h = (tag, attrs = {}, ...kids) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'html') el.innerHTML = v; // only ever used with our own static strings
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid != null) el.append(kid.nodeType ? kid : document.createTextNode(kid));
    return el;
  };
  const icon = (id) => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', `#${id}`);
    svg.append(use);
    return svg;
  };

  /** The official Google Play badge: a link once the listing is live, otherwise marked "Coming soon". */
  const playBadge = () => {
    const img = h('img', { src: 'assets/img/google-play-badge.png', width: 564, height: 168, alt: 'Get it on Google Play' });
    if (ANDROID.playStoreUrl) return h('a', { class: 'play-badge', href: ANDROID.playStoreUrl, rel: 'noopener' }, img);
    return h('span', { class: 'play-badge soon' }, img, h('span', { class: 'soon-label', text: 'Coming soon' }));
  };

  /* ================= header & mobile menu ================= */
  const header = $('.site-header');
  const onScrollHeader = () => header && header.classList.toggle('scrolled', scrollY > 4);
  addEventListener('scroll', onScrollHeader, { passive: true });
  onScrollHeader();

  const menuBtn = $('.menu-btn');
  const nav = $('#site-nav');
  if (menuBtn && nav) {
    const setOpen = (open) => {
      menuBtn.setAttribute('aria-expanded', String(open));
      nav.classList.toggle('open', open);
    };
    menuBtn.addEventListener('click', () => setOpen(menuBtn.getAttribute('aria-expanded') !== 'true'));
    nav.addEventListener('click', (e) => { if (e.target.closest('a')) setOpen(false); });
    addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && nav.classList.contains('open')) { setOpen(false); menuBtn.focus(); }
    });
    matchMedia('(min-width: 820px)').addEventListener('change', (e) => { if (e.matches) setOpen(false); });
  }

  /* ================= scroll effects (fallback when CSS scroll timelines aren't supported) ================= */
  if (!reduceMotion && !supportsScrollTimeline) {
    root.classList.add('io');
    const reveals = $$('.reveal');
    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver((entries) => {
        for (const e of entries) if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
      }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
      reveals.forEach((el) => io.observe(el));
    } else {
      reveals.forEach((el) => el.classList.add('in'));
    }

    const progress = $('.progress');
    const tilt = $('.hero-tilt');
    const floats = $$('.float').map((el) => ({ el, from: el.classList.contains('f-tools') ? 40 : 60, to: el.classList.contains('f-tools') ? -140 : -90 }));
    const depth = $$('.depth');
    let ticking = false;
    const clamp = (v) => Math.min(1, Math.max(0, v));
    const frame = () => {
      ticking = false;
      const y = scrollY;
      const vh = innerHeight;
      const max = root.scrollHeight - vh;
      if (progress) progress.style.transform = `scaleX(${max > 0 ? clamp(y / max) : 0})`;
      if (tilt) {
        const p = clamp(y / (0.7 * vh));
        tilt.style.transform = p >= 1 ? 'none' : `rotateX(${14 * (1 - p)}deg) scale(${0.93 + 0.07 * p}) translateY(${-10 * (1 - p)}px)`;
      }
      for (const f of floats) {
        const p = clamp(y / (1.2 * vh));
        f.el.style.transform = `translate3d(0, ${f.from + (f.to - f.from) * p}px, 0)`;
      }
      for (const el of depth) {
        const r = el.getBoundingClientRect();
        if (r.bottom < -100 || r.top > vh + 100) continue;
        const p = clamp((vh - r.top) / (vh + r.height));
        el.style.transform = `translate3d(0, ${30 - 60 * p}px, 0)`;
      }
    };
    const request = () => { if (!ticking) { ticking = true; requestAnimationFrame(frame); } };
    addEventListener('scroll', request, { passive: true });
    addEventListener('resize', request);
    frame();
  }

  /* ================= sticky feature stage (desktop) ================= */
  const story = $('[data-story]');
  if (story) {
    const steps = $$('[data-step]', story);
    const stage = $('[data-stage]', story);
    const dots = $('[data-stage-dots]', story);
    const shots = steps.map((step, i) => {
      const clone = step.querySelector('figure').cloneNode(true);
      clone.querySelectorAll('img').forEach((img) => { img.loading = i < 2 ? 'eager' : 'lazy'; img.alt = ''; });
      if (i === 0) clone.classList.add('active');
      stage.append(clone);
      dots.append(h('i', i === 0 ? { class: 'active' } : {}));
      return clone;
    });
    let current = -1;
    const activate = (i) => {
      if (i === current) return;
      current = i;
      steps.forEach((s, j) => s.classList.toggle('active', j === i));
      shots.forEach((s, j) => s.classList.toggle('active', j === i));
      [...dots.children].forEach((d, j) => d.classList.toggle('active', j === i));
    };
    activate(0);
    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver((entries) => {
        for (const e of entries) if (e.isIntersecting) activate(steps.indexOf(e.target));
      }, { rootMargin: '-45% 0px -45% 0px' });
      steps.forEach((s) => io.observe(s));
    }
  }

  /* ================= counters (real numbers only) ================= */
  const counters = $$('[data-count]');
  if (counters.length && !reduceMotion && 'IntersectionObserver' in window) {
    counters.forEach((el) => { el.textContent = '0'; });
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        io.unobserve(e.target);
        const el = e.target;
        const target = Number(el.dataset.count);
        const start = performance.now();
        const dur = 1000;
        const tick = (now) => {
          const t = Math.min(1, (now - start) / dur);
          el.textContent = String(Math.round(target * (1 - Math.pow(1 - t, 3))));
          if (t < 1) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }
    }, { threshold: 0.6 });
    counters.forEach((el) => io.observe(el));
  }

  /* ================= 3D: the logo and cards follow the pointer, the feature carousel turns ================= */
  const finePointer = matchMedia('(hover: hover) and (pointer: fine)').matches;
  const hero3d = $('[data-hero3d]');
  const logoTilt = $('[data-logo-tilt]');
  if (hero3d && logoTilt && finePointer && !reduceMotion) {
    hero3d.addEventListener('pointermove', (e) => {
      const r = logoTilt.getBoundingClientRect();
      const dx = (e.clientX - (r.left + r.width / 2)) / innerWidth;
      const dy = (e.clientY - (r.top + r.height / 2)) / innerHeight;
      logoTilt.style.setProperty('--ry', `${(dx * 60).toFixed(2)}deg`);
      logoTilt.style.setProperty('--rx', `${(-dy * 45).toFixed(2)}deg`);
    });
    hero3d.addEventListener('pointerleave', () => { logoTilt.style.removeProperty('--rx'); logoTilt.style.removeProperty('--ry'); });
  }
  if (finePointer && !reduceMotion) {
    for (const card of $$('[data-tilt]')) {
      card.addEventListener('pointermove', (e) => {
        const r = card.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width;
        const y = (e.clientY - r.top) / r.height;
        card.classList.add('tilting');
        card.style.setProperty('--ry', `${((x - 0.5) * 12).toFixed(2)}deg`);
        card.style.setProperty('--rx', `${((0.5 - y) * 10).toFixed(2)}deg`);
        card.style.setProperty('--mx', `${(x * 100).toFixed(1)}%`);
        card.style.setProperty('--my', `${(y * 100).toFixed(1)}%`);
      });
      card.addEventListener('pointerleave', () => {
        card.classList.remove('tilting');
        for (const p of ['--rx', '--ry', '--mx', '--my']) card.style.removeProperty(p);
      });
    }
  }

  const carousel = $('[data-carousel]');
  if (carousel) {
    const ring = $('[data-ring]', carousel);
    const slides = $$('.slide', ring);
    const caption = $('[data-caption-out]', carousel);
    const n = slides.length;
    let index = 0;
    let turns = 0; // keeps growing, so the ring always turns the short way round
    const show = (i) => {
      const target = ((i % n) + n) % n;
      let d = (target - index + n) % n;
      if (d > n / 2) d -= n;
      turns += d;
      index = target;
      ring.style.setProperty('--angle', `${(-turns * 360) / n}deg`);
      slides.forEach((s, j) => s.classList.toggle('active', j === index));
      if (caption) caption.textContent = slides[index].dataset.caption;
    };
    if (reduceMotion) {
      carousel.classList.add('flat');
    } else {
      let timer = 0;
      let paused = false;
      let visible = false;
      const stop = () => { clearInterval(timer); timer = 0; };
      const start = () => { stop(); if (!paused && visible && !document.hidden) timer = setInterval(() => show(index + 1), 3600); };
      $('[data-prev]', carousel).addEventListener('click', () => { show(index - 1); start(); });
      $('[data-next]', carousel).addEventListener('click', () => { show(index + 1); start(); });
      slides.forEach((s, j) => s.addEventListener('click', () => { show(j); start(); }));
      carousel.addEventListener('pointerenter', () => { paused = true; stop(); });
      carousel.addEventListener('pointerleave', () => { paused = false; start(); });
      carousel.addEventListener('focusin', () => { paused = true; stop(); });
      carousel.addEventListener('focusout', () => { paused = false; start(); });
      document.addEventListener('visibilitychange', start);
      if ('IntersectionObserver' in window) {
        new IntersectionObserver(([e]) => { visible = e.isIntersecting; start(); }, { threshold: 0.3 }).observe(carousel);
      }
      show(0);
    }
  }

  /* ================= workspace tabs ================= */
  const tablist = $('[data-tabs]');
  if (tablist) {
    const tabs = $$('[role="tab"]', tablist);
    const panels = tabs.map((t) => document.getElementById(t.getAttribute('aria-controls')));
    const select = (i, focus) => {
      tabs.forEach((t, j) => {
        const on = i === j;
        t.setAttribute('aria-selected', String(on));
        t.tabIndex = on ? 0 : -1;
        panels[j].hidden = !on;
        panels[j].classList.toggle('enter', on);
      });
      if (focus) tabs[i].focus();
    };
    tabs.forEach((t, i) => {
      t.addEventListener('click', () => select(i, false));
      t.addEventListener('keydown', (e) => {
        const n = tabs.length;
        const next = { ArrowRight: (i + 1) % n, ArrowLeft: (i - 1 + n) % n, Home: 0, End: n - 1 }[e.key];
        if (next != null) { e.preventDefault(); select(next, true); }
      });
    });
    panels.forEach((p) => p.setAttribute('tabindex', '0'));
    select(0, false);
    panels[0].classList.remove('enter');
  }

  /* ================= copy buttons ================= */
  async function copyText(text, btn) {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch {
      const ta = h('textarea', { style: 'position:fixed;opacity:0', readonly: true });
      ta.value = text;
      document.body.append(ta);
      ta.select();
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      ta.remove();
    }
    if (btn) {
      const label = btn.dataset.label || btn.textContent;
      btn.dataset.label = label;
      btn.textContent = ok ? 'Copied' : 'Press ⌘C';
      setTimeout(() => { btn.textContent = label; }, 1600);
    }
  }

  /* ================= downloads: manifest + device detection ================= */
  const PLATFORM_NAMES = { mac: 'Mac', windows: 'Windows', android: 'Android', ios: 'iPhone & iPad', linux: 'Linux' };
  const ARCH_NAMES = { mac: { arm64: 'Apple Silicon', x64: 'Intel', universal: 'Apple Silicon & Intel' }, windows: { x64: '64-bit', arm64: 'Arm' }, linux: { x64: 'x64', arm64: 'Arm64' } };
  const KIND_NAMES = { dmg: 'Disk image (.dmg)', zip: 'Zip archive (.zip)', exe: 'Installer (.exe)', msi: 'Installer (.msi)', apk: 'APK', appimage: 'AppImage', deb: '.deb package' };

  const fmtSize = (b) => {
    if (!Number.isFinite(b) || b <= 0) return '';
    const mb = b / 1e6;
    return mb >= 100 ? `${Math.round(mb)} MB` : `${mb.toFixed(1)} MB`;
  };
  const fmtDate = (d) => {
    const date = new Date(`${d}T00:00:00`);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
  };
  const fileUrl = (f) => (/^https:\/\//i.test(f.file) ? f.file : `downloads/${encodeURIComponent(f.file)}`);
  const fileLabel = (f) => {
    const arch = ARCH_NAMES[f.platform]?.[f.arch];
    return arch ? `${PLATFORM_NAMES[f.platform] || f.platform} — ${arch}` : PLATFORM_NAMES[f.platform] || f.platform;
  };

  async function loadManifest() {
    try {
      const res = await fetch(MANIFEST_URL, { cache: 'no-cache' });
      if (!res.ok) return null;
      const m = await res.json();
      if (!m || !Array.isArray(m.files)) return null;
      m.files = m.files.filter((f) => f && typeof f.file === 'string' && typeof f.platform === 'string' && /^[\w.\-]+$|^https:\/\//.test(f.file));
      m.files.forEach((f) => { f.platform = f.platform.toLowerCase(); f.kind = String(f.kind || f.file.split('.').pop()).toLowerCase(); });
      await verifyRelease(m);
      return m;
    } catch {
      return null;
    }
  }

  /**
   * Checks the installers that live on GitHub Releases against the published release, so a button is
   * never shown for a file that isn't there. Files that are missing are taken off the list and
   * remembered in m.missing (their platforms show "Download unavailable"). If GitHub can't be reached
   * (offline, rate limit), the list is used as it is.
   */
  async function verifyRelease(m) {
    m.missing = [];
    const remote = m.files.filter((f) => /^https:\/\/github\.com\//.test(f.file));
    if (!remote.length || !m.repo || !/^[\w.-]+\/[\w.-]+$/.test(m.repo)) return;
    const tag = m.tag || `v${m.version}`;
    let assets = null;
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 5000);
      const res = await fetch(`https://api.github.com/repos/${m.repo}/releases/tags/${encodeURIComponent(tag)}`, { signal: ctl.signal, headers: { Accept: 'application/vnd.github+json' } });
      clearTimeout(timer);
      if (res.status === 404) assets = [];
      else if (res.ok) assets = ((await res.json()).assets || []).filter((a) => a.state === 'uploaded').map((a) => a.name);
    } catch {
      assets = null;
    }
    if (assets === null) return;
    const have = new Set(assets);
    for (const f of remote) {
      if (!have.has(decodeURIComponent(f.file.split('/').pop()))) m.missing.push(f);
    }
    m.files = m.files.filter((f) => !m.missing.includes(f));
    m.releasesUrl = `https://github.com/${m.repo}/releases`;
  }

  /**
   * Download button states: "Starting download…" right after the click, then "Download started"
   * (the browser has the file from here), then back to normal.
   */
  function trackDownload(a) {
    a.addEventListener('click', () => {
      if (a.classList.contains('dl-busy')) return;
      const label = a.querySelector('.dl-label') || a.appendChild(h('span', { class: 'dl-label' }));
      const original = a.dataset.label || label.textContent;
      a.dataset.label = original;
      a.classList.add('dl-busy');
      label.textContent = 'Starting download…';
      setTimeout(() => {
        a.classList.remove('dl-busy');
        a.classList.add('dl-done');
        label.textContent = 'Download started';
      }, 1400);
      setTimeout(() => {
        a.classList.remove('dl-done');
        label.textContent = original;
      }, 7000);
    });
  }

  function webglRenderer() {
    try {
      const gl = document.createElement('canvas').getContext('webgl');
      if (!gl) return '';
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      return String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '');
    } catch {
      return '';
    }
  }

  async function detectDevice() {
    const ua = navigator.userAgent || '';
    const uad = navigator.userAgentData;
    const platform = (uad && uad.platform) || navigator.platform || '';
    let os = 'unknown';
    if (/android/i.test(ua) || /android/i.test(platform)) os = 'android';
    else if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) os = 'ios';
    else if (/^Win/i.test(platform) || /Windows/.test(ua)) os = 'windows';
    else if (/^Mac/i.test(platform) || /Macintosh|Mac OS X/.test(ua)) os = 'mac';
    else if (/CrOS/.test(ua)) os = 'chromeos';
    else if (/Linux|X11/.test(ua)) os = 'linux';

    let arch = null;
    let sure = false;
    if (os === 'mac' || os === 'windows' || os === 'linux') {
      if (uad && uad.getHighEntropyValues) {
        try {
          const v = await uad.getHighEntropyValues(['architecture']);
          if (v.architecture === 'arm') { arch = 'arm64'; sure = true; }
          else if (v.architecture === 'x86') { arch = 'x64'; sure = true; }
        } catch { /* not allowed: fall through */ }
      }
      if (!sure && os === 'mac') {
        const r = webglRenderer();
        if (/Apple M\d/i.test(r)) { arch = 'arm64'; sure = true; }
        else if (/Intel|AMD|Radeon|NVIDIA|GeForce/i.test(r)) { arch = 'x64'; sure = true; }
        // Safari reports just "Apple GPU" on every Mac, so it can't tell us.
      }
      if (!sure && os !== 'mac') { arch = 'x64'; } // Windows/Linux default; Windows on Arm runs x64 apps
    }
    return { os, arch, sure };
  }

  /** The best file for this device, or what to say instead. */
  function recommend(manifest, dev) {
    const files = manifest ? manifest.files : [];
    const of = (p) => files.filter((f) => f.platform === p);
    const pref = (list) => list.find((f) => f.kind === 'dmg' || f.kind === 'exe' || f.kind === 'apk') || list[0];
    if (dev.os === 'ios') return { type: 'ios' };
    if (dev.os === 'android' && !files.some((f) => f.platform === 'android')) return { type: 'play' };
    if (manifest && manifest.missing && manifest.missing.some((f) => f.platform === (dev.os === 'chromeos' ? 'linux' : dev.os)) && !files.some((f) => f.platform === dev.os)) return { type: 'unavailable', os: dev.os };
    const list = of(dev.os === 'chromeos' ? 'linux' : dev.os);
    if (!PLATFORM_NAMES[dev.os]) return { type: 'unknown' };
    if (!list.length) return { type: 'soon', os: dev.os };
    if (dev.os === 'mac') {
      const arm = pref(list.filter((f) => f.arch === 'arm64'));
      const intel = pref(list.filter((f) => f.arch === 'x64'));
      const uni = pref(list.filter((f) => f.arch === 'universal'));
      if (uni) return { type: 'file', file: uni };
      if (dev.sure && dev.arch === 'arm64' && arm) return { type: 'file', file: arm };
      if (dev.sure && dev.arch === 'x64' && intel) return { type: 'file', file: intel };
      if (arm && intel) return { type: 'choose', files: [arm, intel] };
      // only one Mac build exists: offer it, and say which Macs it's for
      return { type: 'file', file: arm || intel, unsureArch: true };
    }
    if (dev.os === 'windows' || dev.os === 'linux') {
      return { type: 'file', file: pref(list.filter((f) => f.arch === dev.arch)) || pref(list.filter((f) => f.arch === 'x64')) || pref(list) };
    }
    return { type: 'file', file: pref(list) };
  }

  /* ---------- install help (shared by the home page sheet and the download page) ---------- */
  const INSTALL_STEPS = {
    mac: [
      'Open the downloaded <strong>.dmg</strong> and drag <strong>Jape</strong> into <strong>Applications</strong>.',
      'Jape isn\'t notarized by Apple yet, so macOS blocks the first launch. On macOS 14 or earlier: <strong>Control-click Jape</strong> in Applications, choose <strong>Open</strong>, then <strong>Open</strong> again.',
      'On macOS 15 or later: open Jape once, then go to <strong>System Settings → Privacy &amp; Security</strong>, scroll down and click <strong>Open Anyway</strong>.',
    ],
    android: [
      'Open the downloaded <strong>.apk</strong> from your notifications or the Downloads app.',
      'If Android asks, allow your browser to <strong>install unknown apps</strong>, then go back.',
      'Tap <strong>Install</strong>. (Jape will also be on Google Play soon.)',
    ],
    windows: [
      'Run the downloaded <strong>.exe</strong> installer.',
      'The installer isn\'t code-signed yet, so Windows SmartScreen may say <em>“Windows protected your PC”</em>. Click <strong>More info</strong>, then <strong>Run anyway</strong>.',
      'Choose where to install Jape and finish the installer.',
    ],
    linux: [
      'Make the downloaded file executable (right-click → Properties → Allow executing, or <code>chmod +x</code>).',
      'Double-click it to run Jape.',
    ],
  };

  function showInstallSheet(sheet, file) {
    if (!sheet) return;
    const steps = INSTALL_STEPS[file.platform];
    sheet.replaceChildren(
      h('h2', { text: 'Your download has started' }),
      steps ? h('ol', {}, steps.map((s) => h('li', { html: s }))) : null,
      h('p', { class: 'more' }, h('a', { href: `${DOWNLOAD_PAGE}#install-${file.platform}`, text: 'More install help and checksums' })),
    );
    sheet.hidden = false;
    sheet.focus({ preventScroll: true });
    sheet.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'nearest' });
  }

  async function shareLink(btn) {
    const url = new URL(DOWNLOAD_PAGE, location.href).href;
    if (navigator.share) {
      try { await navigator.share({ title: 'Download Jape', url }); return; } catch { /* cancelled */ }
    }
    copyText(url, btn);
  }

  /* ---------- home page: primary download buttons ---------- */
  function renderPrimary(manifest, dev) {
    const rec = recommend(manifest, dev);
    const sample = !!(manifest && manifest.sample);
    for (const btn of $$('[data-dl="primary"]')) {
      const cta = btn.parentElement;
      const sheet = cta.parentElement.querySelector('[data-install-sheet]');
      const meta = cta.parentElement.querySelector('[data-dl="meta"]');
      const others = cta.querySelector('[data-dl="others"]');
      const label = btn.querySelector('.dl-label');
      const metaParts = [];

      const wireFile = (a, f) => {
        if (sample) { a.href = `${DOWNLOAD_PAGE}#${f.platform}`; return; } // sample files don't exist
        a.href = fileUrl(f);
        a.setAttribute('download', '');
        trackDownload(a);
        a.addEventListener('click', () => showInstallSheet(sheet, f));
      };

      if (rec.type === 'file') {
        const f = rec.file;
        label.textContent = f.platform === 'android' ? 'Download for Android' : `Download for ${fileLabel(f)}`;
        wireFile(btn, f);
        if (rec.unsureArch) metaParts.push(f.arch === 'arm64' ? 'For Macs with Apple Silicon' : 'For Intel Macs');
        metaParts.push(`Version ${f.version || manifest.version}`, fmtSize(f.size), `.${f.kind}`);
      } else if (rec.type === 'choose') {
        const [arm, intel] = rec.files;
        label.textContent = 'Download for Apple Silicon';
        wireFile(btn, arm);
        const intelBtn = h('a', { class: 'btn btn-secondary btn-lg' }, icon('i-download'), 'Download for Intel Mac');
        wireFile(intelBtn, intel);
        if (others) others.replaceWith(intelBtn); else cta.append(intelBtn);
        metaParts.push(`Version ${manifest.version}`, 'Not sure? Apple menu → About This Mac: “Chip Apple M…” is Apple Silicon');
      } else if (rec.type === 'play') {
        if (ANDROID.playStoreUrl) {
          label.textContent = 'Get it on Google Play';
          btn.href = ANDROID.playStoreUrl;
          btn.rel = 'noopener';
          metaParts.push('Free on Google Play');
        } else {
          label.textContent = 'See all downloads';
          btn.href = DOWNLOAD_PAGE;
          metaParts.push('Jape for Android is coming soon to Google Play');
        }
        if (others) others.remove();
      } else if (rec.type === 'unavailable') {
        label.textContent = 'See all downloads';
        btn.href = DOWNLOAD_PAGE;
        if (others) others.remove();
        metaParts.push(`The ${PLATFORM_NAMES[rec.os]} download isn't available right now`);
      } else if (rec.type === 'soon') {
        // nothing to download for this device yet: point to what exists, say so plainly
        label.textContent = 'See all downloads';
        btn.href = DOWNLOAD_PAGE;
        if (others) others.remove();
        metaParts.push(`Jape for ${PLATFORM_NAMES[rec.os]} is coming soon`);
      } else if (rec.type === 'ios') {
        label.textContent = 'See all downloads';
        btn.href = DOWNLOAD_PAGE;
        const share = h('button', { class: 'btn btn-secondary btn-lg', type: 'button' }, 'Send link to my computer');
        share.addEventListener('click', () => shareLink(share));
        if (others) others.replaceWith(share); else cta.append(share);
        metaParts.push('Jape isn\'t available on iPhone or iPad yet');
      } else {
        label.textContent = 'Download Jape';
        btn.href = DOWNLOAD_PAGE;
      }

      if (dev.os === 'android' && rec.type !== 'file' && !ANDROID.playStoreUrl && !cta.querySelector('button')) {
        const share = h('button', { class: 'btn btn-secondary btn-lg', type: 'button' }, 'Send link to my computer');
        share.addEventListener('click', () => shareLink(share));
        cta.append(share);
      }
      if (sample) metaParts.push('Sample download list for development');
      if (meta) meta.replaceChildren(...metaParts.filter(Boolean).map((t) => h('span', { text: t })));
    }
  }

  /* ---------- home page: Android section ---------- */
  function renderAndroid(manifest) {
    const status = $('[data-android-status]');
    if (!status) return;
    const actions = $('[data-android-actions]');
    const apk = manifest && !manifest.sample && manifest.files.find((f) => f.platform === 'android');
    status.textContent = ANDROID.playStoreUrl ? 'Available on Google Play' : apk ? `Available now as an APK · ${fmtSize(apk.size)}` : 'Coming soon to Google Play';
    status.classList.toggle('live', !!(ANDROID.playStoreUrl || apk));
    const kids = [];
    if (apk) kids.push(h('a', { class: 'btn btn-primary btn-lg', href: fileUrl(apk), download: true }, icon('i-download'), 'Download APK'));
    kids.push(playBadge());
    actions.replaceChildren(...kids);

    if (ANDROID.screenshot) {
      const img = new Image();
      img.onload = () => {
        const visual = $('[data-android-visual]');
        const features = $('[data-android-features]');
        if (!visual || !features) return;
        img.alt = ANDROID.screenshotAlt;
        img.width = img.naturalWidth; img.height = img.naturalHeight;
        const phone = h('figure', { class: 'phone' }, img);
        // keep the feature list, now under the copy
        const list = h('ul', { class: 'ticks', style: 'margin-top:24px' }, $$('.row strong', features).map((s) => h('li', { text: s.textContent })));
        features.replaceWith(phone);
        actions.before(list);
      };
      img.src = ANDROID.screenshot; // 404 → onerror → the feature card stays
    }
  }

  /* ---------- download page ---------- */
  function fileRow(f, sample) {
    const meta = [KIND_NAMES[f.kind] || `.${f.kind}`, fmtSize(f.size)].filter(Boolean).join(' · ');
    const link = h('a', { class: 'btn btn-primary', href: sample ? '#sample' : fileUrl(f), 'aria-disabled': sample ? 'true' : null, download: sample ? null : true },
      icon('i-download'), h('span', { class: 'dl-label', text: sample ? 'Sample only' : 'Download' }));
    if (sample) link.addEventListener('click', (e) => e.preventDefault());
    else trackDownload(link);
    if (!sample) link.addEventListener('click', () => {
      const d = document.getElementById(`install-${f.platform}`);
      if (d) { d.open = true; setTimeout(() => d.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' }), 300); }
    });
    const rows = [
      h('div', { class: 'file-top' },
        h('div', {}, h('div', { class: 'file-name', text: fileLabel(f) }), h('div', { class: 'file-meta', text: meta })),
        link),
      h('div', { class: 'file-meta mono', style: 'word-break:break-all', text: f.file.replace(/^https:\/\/.*\//, '') }),
    ];
    if (/^[0-9a-f]{64}$/i.test(f.sha256 || '')) {
      const copy = h('button', { class: 'copy-btn', type: 'button', 'aria-label': `Copy SHA-256 of ${f.file}` }, 'Copy');
      copy.addEventListener('click', () => copyText(f.sha256.toLowerCase(), copy));
      rows.push(h('div', { class: 'sha' }, h('span', { class: 'file-meta', text: 'SHA-256' }), h('code', { title: f.sha256.toLowerCase(), text: f.sha256.toLowerCase() }), copy));
    }
    return h('div', { class: 'file' }, rows);
  }

  function renderDownloadPage(manifest, dev) {
    const status = $('[data-manifest-status]');
    const sample = !!(manifest && manifest.sample);
    if (!manifest) {
      status.replaceChildren(h('div', { class: 'notice', role: 'status' },
        h('span', {}, h('strong', { text: 'The download list couldn\'t be loaded. ' }), 'Please try again in a moment.')));
    } else {
      const version = $('[data-version]');
      if (version) version.textContent = `Version ${manifest.version}${manifest.date ? `, released ${fmtDate(manifest.date)}` : ''}.`;
      if (sample) {
        status.replaceChildren(h('div', { class: 'notice', role: 'note' },
          h('span', {}, h('strong', { text: 'Sample data. ' }), 'This is a development copy of downloads.json: the files below don\'t exist, so their buttons are disabled.')));
      }
    }

    // platform cards
    for (const card of $$('[data-platform]')) {
      const p = card.dataset.platform;
      const list = $('[data-files]', card);
      const pill = $('.status', card);
      const files = manifest ? manifest.files.filter((f) => f.platform === p) : [];
      if (p === 'ios') continue; // always "Not available yet" (static)
      if (p === 'android') { // the APK (when listed) and the Google Play badge
        const live = !!ANDROID.playStoreUrl || files.length > 0;
        pill.textContent = live ? 'Available' : 'Coming soon';
        pill.classList.toggle('live', live);
        list.replaceChildren(...files.map((f) => fileRow(f, sample)), h('div', { style: 'margin-top:14px' }, playBadge()));
        continue;
      }
      if (files.length) {
        card.hidden = false;
        const help = document.getElementById(`install-${p}`);
        if (help) help.hidden = false;
        pill.textContent = 'Available';
        pill.classList.add('live');
        const order = { arm64: 0, universal: 0, x64: 1 };
        files.sort((a, b) => (order[a.arch] ?? 2) - (order[b.arch] ?? 2) || (a.kind === 'dmg' ? -1 : 1));
        list.replaceChildren(...files.map((f) => fileRow(f, sample)));
      } else if (manifest && manifest.missing && manifest.missing.some((f) => f.platform === p)) {
        card.hidden = false;
        pill.textContent = 'Unavailable';
        list.replaceChildren(h('p', { class: 'file-meta' }, 'This download isn\'t available right now. ',
          h('a', { href: manifest.releasesUrl, rel: 'noopener', text: 'See all releases on GitHub' }), '.'));
      } else if (p === 'linux') {
        card.hidden = true; // only shown when a Linux build is published
      } else {
        pill.textContent = 'Coming soon';
        list.replaceChildren(h('p', { class: 'file-meta', text: p === 'android' ? 'Jape for Android is in development. Google Play: coming soon.' : 'Not published yet.' }));
      }
    }

    // recommendation for this device
    const rec = recommend(manifest, dev);
    const box = $('[data-recommend]');
    const card = document.getElementById(dev.os === 'chromeos' ? 'linux' : dev.os);
    if (card && !card.hidden) card.classList.add('highlight');
    if (!box) return;
    const osIcon = { mac: 'i-apple', windows: 'i-windows', android: 'i-android', ios: 'i-phone', linux: 'i-download' }[dev.os] || 'i-download';
    let title; let text; const actions = [];
    const btnFor = (f, primary = true) => {
      const a = h('a', { class: `btn ${primary ? 'btn-primary' : 'btn-secondary'} btn-lg` }, icon('i-download'), h('span', { class: 'dl-label', text: `Download for ${fileLabel(f)}` }));
      if (sample) { a.href = `#${f.platform}`; } else {
        a.href = fileUrl(f); a.setAttribute('download', '');
        trackDownload(a);
        a.addEventListener('click', () => {
          const d = document.getElementById(`install-${f.platform}`);
          if (d) { d.open = true; setTimeout(() => d.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' }), 300); }
        });
      }
      return a;
    };
    if (rec.type === 'file') {
      title = `Jape for ${fileLabel(rec.file)}`;
      text = [`Version ${rec.file.version || manifest.version}`, fmtSize(rec.file.size), KIND_NAMES[rec.file.kind]].filter(Boolean).join(' · ');
      if (rec.unsureArch) text += rec.file.arch === 'arm64' ? '. This build is for Macs with Apple Silicon.' : '. This build is for Intel Macs.';
      actions.push(btnFor(rec.file));
    } else if (rec.type === 'choose') {
      title = 'Jape for Mac';
      text = 'Which Mac do you have? Apple menu → About This Mac: “Chip Apple M…” means Apple Silicon, “Processor … Intel” means Intel.';
      actions.push(btnFor(rec.files[0]), btnFor(rec.files[1], false));
    } else if (rec.type === 'play') {
      title = ANDROID.playStoreUrl ? 'Jape for Android' : 'Jape for Android is coming soon';
      text = ANDROID.playStoreUrl ? 'Install it from Google Play; updates arrive automatically.' : 'It will be available on Google Play. Meanwhile you can send this page to your computer and get Jape for Mac or Windows.';
      actions.push(playBadge());
    } else if (rec.type === 'unavailable') {
      title = `The ${PLATFORM_NAMES[rec.os]} download isn't available right now`;
      text = 'The file isn\'t on the release server at the moment. Please try again later, or check GitHub Releases.';
      actions.push(h('a', { class: 'btn btn-secondary btn-lg', href: manifest.releasesUrl, rel: 'noopener', text: 'GitHub Releases' }));
    } else if (rec.type === 'soon') {
      title = `Jape for ${PLATFORM_NAMES[rec.os]} is coming soon`;
      text = 'It isn\'t published yet. The builds available today are listed below.';
    } else if (rec.type === 'ios') {
      title = 'Jape isn\'t available for iPhone or iPad yet';
      text = 'You can send this page to your computer and download Jape there.';
      const share = h('button', { class: 'btn btn-primary btn-lg', type: 'button' }, 'Send link to my computer');
      share.addEventListener('click', () => shareLink(share));
      actions.push(share);
    } else {
      return; // unknown device: just show every platform
    }
    if (dev.os === 'android' && rec.type !== 'file' && !ANDROID.playStoreUrl) {
      const share = h('button', { class: 'btn btn-secondary btn-lg', type: 'button' }, 'Send link to my computer');
      share.addEventListener('click', () => shareLink(share));
      actions.push(share);
    }
    box.replaceChildren(
      h('div', { class: 'os-icon' }, icon(osIcon)),
      h('div', {}, h('p', { class: 'eyebrow', style: 'margin:0 0 6px', text: 'Recommended for this device' }), h('h2', { text: title }), h('p', { text })),
      actions.length ? h('div', { class: 'actions' }, actions) : null,
    );
    box.hidden = false;
  }

  /* ---------- boot ---------- */
  const page = document.body.dataset.page;
  if (page === 'home' || page === 'download') {
    Promise.all([loadManifest(), detectDevice()]).then(([manifest, dev]) => {
      root.dataset.os = dev.os;
      if (page === 'home') { renderPrimary(manifest, dev); renderAndroid(manifest); }
      else renderDownloadPage(manifest, dev);
      // deep link to an install section (e.g. download.html#install-mac) opens it
      const target = location.hash && document.getElementById(location.hash.slice(1));
      if (target && target.tagName === 'DETAILS') target.open = true;
    });
  }
})();
