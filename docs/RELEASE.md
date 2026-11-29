# Releasing Jape

One command per platform builds the installers; `npm run release:manifest` then copies them into
`website/downloads/` and writes `downloads.json` (file, size, SHA-256). The download page only shows
what that file lists, so it never links to something that isn't there.

| Platform | Command | Output | Store-ready? |
| --- | --- | --- | --- |
| Mac (Apple Silicon + Intel) | `npm run dist:mac` | `dist/Jape-<v>-arm64.dmg`, `dist/Jape-<v>-x64.dmg` (+ `.zip` for auto-update) | Downloadable now; needs an Apple Developer ID to be notarized |
| Windows (x64) | `npm run dist:win` | `dist/Jape-<v>-x64.exe` | Downloadable now; code signing recommended |
| Android | `cd android && ./gradlew assembleRelease bundleRelease` | `app-release.apk` (website), `app-release.aab` (Play Store) | Signed with your upload key; see `android/PLAY_STORE.md` |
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

`website/` is a static site — no build step. Deploy it to any static host:

- **Large files:** the installers are 130 MB+ each. Many free hosts cap file size (Cloudflare Pages:
  25 MB per file; Netlify and GitHub Pages discourage big binaries). The usual setup is to attach the
  installers to a **GitHub Release** (2 GB per file) and point `downloads.json` at those URLs, or use
  object storage (Cloudflare R2, S3) for `website/downloads/`.
- The privacy policy is at `/privacy.html`; the Play Store asks for its URL.

## Release checklist

1. Bump `version` in `package.json` (and `versionCode`/`versionName` in `android/app/build.gradle.kts`).
2. `npm run typecheck && npm test && npm run smoke`.
3. `npm run dist:mac && npm run dist:win`; build Android.
4. `npm run release:manifest`.
5. Deploy `website/`.
