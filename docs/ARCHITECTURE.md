# Jape architecture

## 1. Engine decision

**Jape runs on Chromium through Electron** (currently Electron 45 → Chromium 156, Node 24).

Options considered for the development machine (MacBook Pro 2017, Intel i5-7360U, 2 cores /
4 threads, 8 GB RAM, 18 GB free disk, macOS 13.7, Command Line Tools only — no full Xcode):

| Option | What it takes | Verdict |
| --- | --- | --- |
| Fork Chromium (like Brave, Edge, Arc) | ~100 GB disk, 16–32 GB RAM, full Xcode, 1–2 days per clean build on this CPU, hours per incremental build | Not possible on this machine |
| CEF (Chromium Embedded Framework) | Prebuilt Chromium, but the shell is C++/Objective-C and needs Xcode; every browser feature (tabs UI, menus, downloads) written in native code | Possible later, far slower to build features |
| **Electron** | Prebuilt Chromium + Node; UI in web tech; ships Chromium security updates with each release | **Chosen** |

What Electron gives us, all from real Chromium:

- Rendering, JavaScript (V8), HTML5/CSS3, WebSockets, WebRTC, service workers, IndexedDB,
  local/session storage, HTTP cache, cookies, downloads, PDF viewer.
- Multi-process architecture with **site isolation** and the **Chromium sandbox** for every
  web page.
- `session` partitions → real isolated storage contexts (cookies, cache, storage, service
  workers) used for identities and private windows.
- `session.extensions` → loading unpacked Chrome extensions (Manifest V3 support in Electron
  is partial: content scripts, background service workers and a subset of `chrome.*` APIs work;
  the Chrome Web Store and APIs like `chrome.identity` do not).
- `safeStorage` → encryption with the macOS Keychain for secrets (passwords, API keys).
- `node:sqlite` → SQLite with no native module to compile.

If Jape ever needs things Electron cannot do (full extension API, Widevine-free custom
networking, Safe Browsing via Chrome's internal service), the module boundaries below let the
shell move to CEF or a Chromium fork without rewriting product features.

## 2. Process model

```
┌──────────────────────── Main process (Node, TypeScript) ────────────────────────┐
│ browser/   windows, menus, context menus        database/  SQLite + migrations   │
│ security/  web-page hardening, ad blocking       settings/  validated settings    │
│ accounts/  profile + Google sign-in              downloads/ download manager      │
│ history/ bookmarks/ notes/ tabs/  data stores    core/      IPC, URL helpers      │
└──────────────┬───────────────────────────────────────────────┬──────────────────┘
               │ contextBridge (preload.ts) — the only API the UI gets
┌──────────────▼──────────────┐              ┌─────────────────▼─────────────────┐
│ UI renderer (Jape's chrome) │  <webview>   │ Web page renderers (one per site)  │
│ sandboxed, no Node, CSP     │─────────────▶│ sandboxed, site-isolated, no Node, │
│ src/ui                      │              │ no preload, own session partition  │
└─────────────────────────────┘              └────────────────────────────────────┘
```

Jape's own UI is served from `jape-ui://app/` (`src/browser/ui-protocol.ts`), registered only on
the UI session, so the packaged app can disable file:// privileges (Electron fuses in
`package.json` → `build.electronFuses`). Security modules live in `src/security/`: web-page
hardening, permissions (one request/check/device handler and certificate verifier per web
session), the navigation guard (HTTPS-Only, Safe Browsing), privacy (third-party cookies, GPC,
clear on exit via the shared request-header pipeline in `request-headers.ts`).

Sessions: `src/browser/web-sessions.ts` hands out every session web pages use — `persist:jape`
(default identity), `persist:jape-id-<id>` (other identities, saved to disk) and
`jape-private-<id>` (private tabs, memory only). `src/browser/partitions.ts` is the allow-list;
the webview hardening rejects any other partition. Features that must apply to every session
(user agent, downloads, ad blocking, password autofill) register once with `onSession()`.

Rules:

1. Web pages never get Node or access to Jape's IPC. The only scripts Jape adds to pages are
   the ad blocker's and the password manager's (`src/passwords/webview-preload.ts`). Both run in
   Chromium's isolated world, expose nothing to the page, and only talk to dedicated main-process
   handlers that derive the page's origin from the sender, never from the message.
2. The UI renderer only reaches the system through `window.jape` (see `src/preload.ts`).
   Every IPC handler validates its input as if it came from an attacker.
3. Chromium security features stay on: sandbox, context isolation, site isolation, certificate
   validation. Nothing in Jape disables `webSecurity`.

## 3. Source layout

```
src/
  main.ts            app entry: wires modules together
  preload.ts         window.jape bridge for the UI
  core/              shared helpers (URLs, IPC registration, app paths)
  database/          SQLite connection, schema migrations, legacy JSON import
  settings/          settings defaults + validation
  accounts/          local profile, Google account linking
  bookmarks/ history/ notes/ tabs/   data stores (one file each, plain SQL)
  downloads/         download manager
  security/          web-page hardening, ad & tracker blocking
  browser/           main window, app menu, context menus
  ui/                the browser interface (renderer)
tests/               automated tests (Vitest) + Electron smoke test
docs/                architecture, roadmap
```

Feature modules, each with a main-process side (`src/<name>/`, IPC channels `<prefix>:*`) and a
React screen (`src/renderer/<name>/`):

- `business/` (`biz:*`): clients, projects, tasks, invoices, company details; SQLite tables
  `biz_*` (migration 2); invoice PDFs rendered in a hidden, JavaScript-free window.
- `developer/` (`dev:*`): API playground sending through an isolated in-memory session,
  collections/environments/history encrypted with `safeStorage`; JSON tools and utilities.
- `ai/` (`ai:*`): Claude via the official Anthropic SDK, streamed to the UI as `ai:event`
  messages; key from `ANTHROPIC_API_KEY` or saved encrypted with `safeStorage`.

The React screens are bundled by Vite (`vite.config.mts`) into `src/ui/gen/` and mounted into the
browser UI by `src/renderer/main.tsx` (`window.japeWorkspaces`). They reach the main process only
through `window.japeApi`, which allows `dev:`, `biz:` and `ai:` channels and nothing else, and ask
the browser about tabs through `window.japeBrowser` (`src/ui/features.js`).

Planned modules (see `docs/ROADMAP.md`): `workspaces/`, `freelancer/`, `network/`, `extensions/`,
`automation/`.

Each data module exports a small store created from a database handle
(`createBookmarksStore(db)`), so it can be unit-tested against an in-memory database.

## 4. Data

- `~/Library/Application Support/Jape/jape.db` — SQLite (WAL mode). Schema changes are
  numbered migrations in `src/database/migrations.ts`; `PRAGMA user_version` tracks the
  current version.
- Legacy `jape.json` (Jape ≤ 0.1) is imported once on first launch and kept as
  `jape.json.migrated` as a backup.
- Web data (cookies, cache, IndexedDB…) lives in Chromium's own storage for the
  `persist:jape` partition, never in Jape's database.
- Secrets (future: passwords, API keys) are encrypted with `safeStorage` before being stored.

## 5. Build

- TypeScript (`tsc`) compiles `src/**/*.ts` to `out/`. `package.json` → `"main": "out/main.js"`.
- `npm test` runs unit tests; `npm run smoke` launches the real app hidden, with a throwaway
  profile, and fails if the UI logs errors.
- `electron-builder` packages for macOS (Intel now; Apple Silicon and Windows are build
  targets of the same code, see roadmap Phase 10).
