# Jape

A simple desktop web browser built on Chromium, via [Electron](https://www.electronjs.org/).

## Features

- **Security Center** (sidebar → Security): site permissions prompts, HTTPS-Only, phishing & malware protection (with a Google Safe Browsing key), download warnings, third-party cookie blocking, Global Privacy Control, Password Checkup; click the padlock for site information
- **Tools menu** (four-squares button in the toolbar):
  - **Peek**: Shift-click a link to preview it without leaving your page
  - **Reader view** (⌥⌘R): clean, distraction-free articles
  - **Screenshot & annotate** (⌥⌘S, full page ⌥⇧⌘S): boxes, arrows, text, redaction; copy or save
  - **Focus sessions**: a timer that blocks distracting sites everywhere until it ends
  - **Web panels** (⌥⌘P): WhatsApp, Slack, Calendar, ChatGPT… in a side drawer that stays signed in
- **Passwords**: saves logins and fills them in next time (encrypted with your Keychain); **Import from Chrome** brings over bookmarks, history and passwords
- **Time tracking & proposals** in Business, turning hours and accepted quotes into invoices
- **Identities**: separate Personal / Work / Client profiles with their own logins and cookies (switcher at the bottom of the sidebar)
- **Private tabs** (⇧⌘N) and **split view** (⌘\\)
- **Default browser**: Settings → Default browser (in the installed app)
- **Business**: clients (CRM), projects, tasks and invoices with PDF export, all stored on this computer
- **Developer**: API playground, JSON tools, encoders, regex/JWT/UUID/timestamp/colour/hash utilities, localhost shortcuts
- **AI Assistant** (Claude): summarize or compare tabs, write emails, explain code, extract data to CSV. Needs an Anthropic API key (Settings in the AI Assistant, or `ANTHROPIC_API_KEY`)
- First-run setup wizard: link your Google account, pick a theme and color, choose a search engine and privacy options
- **Sign in with Google**: signs Jape in to Google itself, so Gmail, YouTube, Drive and other Google sites are signed in too. If Jape is already signed in to Google, setup offers **Continue as …**. You can also use any email instead, and link Google later in **Settings → Account**. Signing out of Jape (**File → Sign Out**) also signs you out of Google in Jape.
- Address bar: type a URL or search terms, then press Enter or click **Go**
- Back, Forward, Reload/Stop and Home
- Start page with a search box, quick links with real site logos, and your bookmarks
- Bookmarks: click ☆ to save a page
- Dark mode
- Loading indicator, and an error page with **Try again**

### Keyboard shortcuts

On Windows/Linux, use Ctrl instead of ⌘.

| Shortcut | Action |
| --- | --- |
| ⌘L | Focus address bar |
| ⌘R | Reload |
| ⌘[ / ⌘] | Back / Forward |
| ⇧⌘H | Home |
| ⌘D | Bookmark this page |
| ⇧⌘B | Show bookmarks |
| ⇧⌘D | Toggle dark mode |
| ⌥⌘I | Developer tools for the current page |

## Run it

You need [Node.js](https://nodejs.org/) 22.13 or newer.

```bash
npm install
npm start        # compiles the TypeScript, then opens Jape
```

## Test it

```bash
npm test         # unit tests (Vitest)
npm run smoke    # launches the real app hidden, with a throwaway profile, and checks it end to end
                 # (JAPE_SMOKE_SHOTS=<dir> also saves screenshots of each screen and a sample invoice PDF)
npm run typecheck
```

## Build an installer

Installers are written to `dist/`.

```bash
npm run dist:mac     # .dmg and .zip (run on macOS)
npm run dist:win     # .exe installer (best run on Windows)
npm run dist:linux   # .AppImage (best run on Linux)
npm run pack         # unpacked app only, which is quick for testing
```

The builds are unsigned, so macOS and Windows will warn the first time you open the app. On macOS, right-click the app → **Open**.

## Release a new version

Releases are built and published by GitHub Actions (`.github/workflows/release.yml`), on GitHub's own
macOS, Windows and Linux machines:

```bash
npm version 1.0.1 --no-git-tag-version   # bump package.json (and package-lock.json)
git commit -am "Jape 1.0.1"
git tag v1.0.1
git push origin main v1.0.1
```

The workflow checks that the tag matches `package.json`, runs the type check and tests, builds
`Jape-<version>-arm64.dmg`, `Jape-<version>-x64.dmg`, `Jape-<version>-x64-setup.exe` and
`Jape-<version>-x64.AppImage`, attaches them (plus the Android APK from `website/downloads/` and a
`SHA256SUMS.txt`) to a GitHub Release, and then republishes the website. The website's download list
is generated from that release (`scripts/site-manifest.mjs`), so no download link is ever edited by
hand, and the site also checks with GitHub before showing a button.

The website itself is published from `website/` to the `gh-pages` branch by
`.github/workflows/pages.yml` whenever it changes.

## How it's built

Jape runs on Chromium through Electron. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for why, how the
processes and modules fit together, and how data is stored, and [docs/ROADMAP.md](docs/ROADMAP.md) for
what's done and what's next.

```
src/
  main.ts        App entry: wires the modules together
  preload.ts     window.jape, the only API the UI can call
  core/          IPC handlers, URL helpers, smoke test
  database/      SQLite, schema migrations, one-time import of the old jape.json
  settings/      Settings defaults and validation
  accounts/      Profile and Google sign-in
  bookmarks/ history/ notes/ tabs/   Data stores
  downloads/     Download manager
  security/      Web page hardening, ad & tracker blocking
  browser/       Main window, app menu, context menus
  ui/            The browser interface (HTML, CSS, JS)
tests/           Unit tests
docs/            Architecture and roadmap
build/icon.png   App icon used for installers
```

Data lives in `~/Library/Application Support/Jape/jape.db`. Web pages run in a sandboxed view with no
access to your computer.
