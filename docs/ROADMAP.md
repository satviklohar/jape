# Jape roadmap

Status legend: ✅ done · 🚧 in progress · ⬜ not started · 🔑 needs an external account, API key
or server before it can work (Jape will say so in the UI instead of pretending).

Each phase ends with: build, tests, smoke test, docs updated.

## Phase 1 — Inspect ✅

- Machine: Intel i5 (2c/4t), 8 GB RAM, 18 GB free, macOS 13.7, Command Line Tools, Node 24.
- Existing app: working Electron browser (tabs, history, bookmarks, downloads, ad blocking,
  setup wizard with Google sign-in), vanilla JS, data in a JSON file.
- Decision: stay on Electron/Chromium (see `ARCHITECTURE.md` §1).

## Phase 2 — Architecture & core 🚧 (core done 2026-11-27)

- ✅ TypeScript main process split into modules (`src/<module>`)
- ✅ SQLite database with migrations; one-time import of the old JSON data
- ✅ Unit tests (Vitest, 23 tests) + hidden Electron smoke test (also passes on the packaged app)
- ✅ IPC only accepted from Jape's own UI window; single-instance lock
- ✅ React + Vite for new screens (workspaces); the original browser chrome (tabs, toolbar, panels) is still vanilla JS and will be ported in Phase 3

## Phase 3 — Everyday browsing 🚧 (started 2026-11-27)

What makes Jape usable as a main browser, in priority order:

- ✅ Import from Chrome: bookmarks, history, saved passwords (Passwords → Import)
- ✅ Password manager: offers to save after a successful login, autofills on the exact site, encrypted with the macOS Keychain; never in private tabs
- ✅ Set Jape as the default browser (Settings; installed app only); links from other apps open as tabs
- ✅ Identities: Personal / Work / Client profiles, each its own Chromium session (separate
  cookies, logins, storage); switcher at the bottom of the sidebar, managed in Settings
- ✅ Private tabs (⇧⌘N): in-memory session, no history or saved tabs, wiped when the last one closes
- ✅ Split view (⌘\\): two pages side by side; click a side to focus it
- ✅ Project tabs: a project's links are its tab group — "Add open tabs" / "Open all as tabs"
- Later: port the browser chrome (sidebar, toolbar, panels) to React; bookmark folders;
  history date/site filters

## Phase 3b — Browser tools ✅ (2026-11-28)

- ✅ Tools menu; Peek (Shift-click), Reader view, Screenshot & annotate (visible / full page, redact), Focus sessions (site blocking in every session), Web panels
- ✅ Professional browser chrome; private tabs with their own page and look; layout audit in the smoke test (no clipped buttons or dropdowns)

## Phase 3c — Everyday power features ✅ (2026-11-28)

- ✅ PDF viewer in the tab (Chromium's built-in viewer)
- ✅ Spelling suggestions + "Add to Dictionary" in the right-click menu
- ✅ Search shortcuts in the address bar (`yt`, `gh`, `wiki`, `maps`, `img`, `amz`, `reddit`, `stack`, `npm`, `mdn`, `tr`, `ddg`) plus your own (Settings → Search); more engines: Ecosia, Startpage, Yahoo, Qwant, Mojeek
- ✅ Picture in picture (Tools menu / command bar)
- ✅ Send to phone: QR code of the current page, drawn locally
- ✅ Screen sharing for web pages: Jape's own screen/window picker (macOS Screen Recording permission explained); a saved Block still refuses
- ✅ Performance panel: memory and CPU per tab, sleep tabs, Memory saver timing (5/10/30/60 min)
- ✅ Spaces: separate sets of tabs (Work, Personal, Client A…) with colour and an optional linked identity; ⌃1–9 / ⌃← ⌃→
- ✅ Downloads manager: speed, time left, pause/resume, retry, history (last 200), search/filters, drag out, Dock badge and progress, notifications

## Phase 4 — Business & developer workspaces 🚧 (first release 2026-11-27)

- ✅ Sidebar navigation: Home, Projects, Business, Developer, AI Assistant + Bookmarks/History/Downloads/Settings
- ✅ Business: overview, clients (CRM + communication log), projects, tasks, invoices (integer-cent maths, PDF export), company details
- ✅ Developer: API playground (environments, collections, history; encrypted with Keychain), JSON tools, utilities, localhost shortcuts
- ✅ Professional design system: section rail, breadcrumb headers, dense tables, status dots
- ✅ Time tracking: timer per project/task, manual entries, weekly report + CSV, turn hours into invoice lines
- ✅ Proposals & quotes: sections + pricing, PDF export, convert an accepted proposal into an invoice
- ⬜ Client feedback: screenshot a page, annotate it, export a feedback report

## Phase 5 — AI 🚧 (first release 2026-11-27)

- ✅ AI Assistant (claude-opus-5-5, streaming): ask, summarize, compare tabs, write email, explain code, extract data → CSV; reads only tabs the user ticks; extra confirmation for private sites; key in Keychain or ANTHROPIC_API_KEY; on/off switch; server-side refusal fallback
- ⬜ Read PDFs open in a tab; save answers into a project's notes

## Phase 6 — Security & privacy ✅ (2026-11-28)

- ✅ Site permissions: sites must ask for camera, mic, location, notifications, screen, MIDI…; remembered per identity; device APIs (USB/HID/serial) always refused; Jape's own UI gets none
- ✅ Site information (padlock): connection + certificate, per-site permissions, cookies & site data, trackers blocked
- ✅ HTTPS-Only mode with a warning page and per-site exceptions; plain-language certificate error pages (no bypass)
- ✅ Safe Browsing (phishing/malware) — opt-in, 🔑 needs a free Google Safe Browsing API key
- ✅ Download warnings for apps, installers and scripts (paused until you choose); macOS quarantine on every download
- ✅ Third-party cookie blocking, Global Privacy Control, optional clear-on-exit
- ✅ Password Checkup: weak, reused, and leaked (Have I Been Pwned, k-anonymity)
- ✅ Security Center workspace
- ✅ Hardened packaged app: Electron fuses (no run-as-node, no NODE_OPTIONS/inspect, asar integrity, cookie encryption, no file:// privileges); UI served from a private jape-ui:// scheme
- Not possible in Electron today: "ask" state for Notification.permission before a site asks; sharing system audio on macOS

## Removed from the plan (2026-11-27)

Cut because they duplicate something Jape already has or cost far more than they're worth:

- Network inspector, website inspector, live CSS editing → Chrome DevTools is built in (⌥⌘I)
- Business email hub → Gmail/Outlook already work in Jape
- Enterprise admin console, remote sign-out, policy server → needs a server and company customers
- Visual workflow automation / action recorder → large and fragile; revisit as an AI feature
- Research knowledge graph → "save to project" covers most of it
- Website uptime / domain monitoring → only runs while Jape is open; dedicated services do it better
- Meeting hub / calendar integration, GitHub integration → need OAuth apps; low value for now

## Phase 7 — Test & fix ⬜

## Phase 8 — Package for macOS Intel 🚧 (installers built 2026-11-29)

- ✅ `npm run dist:mac`: ad-hoc signed .dmg/.zip for Intel and Apple Silicon. The packaged app passes the smoke test except its password check, because the Keychain item belongs to an earlier build (see `docs/RELEASE.md`)
- ✅ Download website (`website/`) with the real installers and checksums; see `docs/RELEASE.md`
- Signed + notarized .dmg needs an Apple Developer ID (🔑)

## Phase 9 — Apple Silicon, Windows & Android 🚧 (installers built 2026-11-29)

- ✅ Apple Silicon .dmg; Windows installer (`npm run dist:win`, untested: no Windows machine here; unsigned, 🔑 code-signing certificate)
- ✅ Android app (`android/`): signed APK for the website, App Bundle for Google Play, store screenshots and checklist (`android/PLAY_STORE.md`, 🔑 Play developer account)
