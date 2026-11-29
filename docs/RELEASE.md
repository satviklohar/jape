# Releasing Jape

Desktop releases are built and published by **GitHub Actions**: push a version tag and
`.github/workflows/release.yml` builds every installer on GitHub's own macOS, Windows and Linux
machines, publishes a GitHub Release, and republishes the website with a download list generated
from that release. Nothing on the website is edited by hand.

| Platform | Command | Output | Store-ready? |
| --- | --- | --- | --- |
| Mac (Apple Silicon + Intel) | release workflow, or `npm run dist:mac` | `Jape-<v>-arm64.dmg`, `Jape-<v>-x64.dmg` | Downloadable now; needs an Apple Developer ID to be notarized |
| Windows (x64) | release workflow, or `npm run dist:win` | `Jape-<v>-x64-setup.exe` | Downloadable now; code signing recommended |
| Linux (x64) | release workflow, or `npm run dist:linux` on Linux | `Jape-<v>-x64.AppImage` | Downloadable now |
| Android | `cd android && ./gradlew assembleRelease bundleRelease` (on your computer: the upload key never goes to GitHub) | copy the APK to `website/downloads/Jape-Android-<v>.apk`; `app-release.aab` for the Play Store | Signed with your upload key; see `android/PLAY_STORE.md` |
| iPhone / iPad | — | — | Not possible on this Mac (see below) |

## Mac

`npm run dist:mac` makes an **ad-hoc signed** build: it runs fine, but because Apple hasn't
notarized it, the first launch needs right-click → **Open** (or System Settings → Privacy &
Security → **Open Anyway**). The download page explains this.

Each ad-hoc build is a "different app" to the Keychain. After installing a new build over an old
one, macOS asks once whether Jape may use **"Jape Safe Storage"** (the key that encrypts saved
passwords and API keys); the user must click **Always Allow**, or saved passwords stay locked. A
Developer ID signature keeps the same identity across updates, so the question doesn't come back.
For the same reason, the smoke test's password check fails on a packaged ad-hoc build on a Mac
where an earlier build created that Keychain item.

To remove that step (recommended before a public launch):

1. Join the Apple Developer Program (US$99/year) and create a **Developer ID Application**
   certificate in Xcode or on developer.apple.com; install it in your Keychain.
2. Create an app-specific password at appleid.apple.com.
3. Build signed + notarized:
   ```sh
   export APPLE_ID="you@example.com"
   export APPLE_APP_SPECIFIC_PASSWORD="xxxx-xxxx-xxxx-xxxx"
   export APPLE_TEAM_ID="ABCDE12345"
   npm run dist:mac:signed
   ```
   This uses the hardened runtime with `build/entitlements.mac.plist` (JIT for Chromium; camera,
   microphone and location only when you allow a site).

**Mac App Store:** possible later, but it needs the same paid account, a separate `mas` build with
App Sandbox entitlements, and App Review. Most browsers (Chrome, Arc, Brave, Firefox) ship as
direct downloads instead, which is what the website does.

**Install window:** the DMG opens on a Jape-branded window (drag Jape into Applications, plus the
first-launch steps). Its background is `build/dmg/background.html`; after editing it, run
`npx electron build/dmg/render.cjs 1 && npx electron build/dmg/render.cjs 2` and
`tiffutil -cathidpicheck build/dmg-background.png build/dmg-background@2x.png -out build/dmg-background.tiff`.
Icon positions are under `build.dmg` in `package.json`.

## Windows

`npm run dist:win` builds an installer (choose the folder, Start-menu shortcut). It isn't code
signed, so Windows SmartScreen shows "Windows protected your PC" → **More info → Run anyway**.
To remove that: buy an OV/EV code-signing certificate (or use Azure Trusted Signing) and set
`CSC_LINK` / `CSC_KEY_PASSWORD` before building. **Microsoft Store:** add the `appx` target and a
Partner Center account (one-time fee).

## Android (Google Play)

See `android/PLAY_STORE.md` for the full checklist (developer account, listing text, Data safety
answers, testing track, privacy policy URL). Keep `android/keystore/` backed up somewhere safe — it
is your **upload key**; without it you can't publish updates (Google can reset it, but it's slow).

## iPhone / iPad (App Store)

Not possible from this machine: iOS apps must be built with Apple's current Xcode, which doesn't run
on macOS 13 on a 2017 MacBook Pro, and publishing needs the paid Apple Developer Program. On iOS,
every browser must use Apple's WebKit engine, so it would be a separate app (Swift/WKWebView).

## Website

`website/` is a static site with no build step, published to GitHub Pages
(`https://satviklohar.github.io/jape/`) from the `gh-pages` branch by `.github/workflows/pages.yml`.
The installers stay on GitHub Releases (2 GB per file); `website/downloads/downloads.json` is
regenerated from the latest release on every deploy by `scripts/site-manifest.mjs`.

- The privacy policy is at `/privacy.html`; the Play Store asks for its URL.

## Release checklist

1. Bump `version` in `package.json` (`npm version 1.0.1 --no-git-tag-version`). For Android, bump
   `versionCode`/`versionName`, build it, and copy the APK into `website/downloads/` (remove the old one).
2. Locally: `npm run typecheck && npm test && npm run smoke`.
3. `git commit -am "Jape 1.0.1" && git tag v1.0.1 && git push origin main v1.0.1`.
4. Watch **Actions → Release** on GitHub (about 15–20 minutes). It fails, without publishing
   anything, if the tag doesn't match `package.json`, the tests fail, or an installer is missing.
5. When it's green, the release is at `https://github.com/satviklohar/jape/releases` and the website's
   download buttons point at it. The website job also checks every download link.

To rebuild an existing release (for example after fixing the workflow), run **Actions → Release →
Run workflow** with the tag; files are replaced in place.

**One-time setting:** GitHub Pages must be set to **Deploy from a branch → `gh-pages` / (root)**
(Settings → Pages). The website workflow publishes to that branch.
