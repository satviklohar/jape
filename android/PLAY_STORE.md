# Publishing Jape for Android on Google Play

Everything here has to be done by you in [Play Console](https://play.google.com/console). Nothing
has been uploaded or published.

**What you're uploading:** `app/build/outputs/bundle/release/app-release.aab` (Play only accepts
the `.aab`). The `.apk` in `app/build/outputs/apk/release/` is for installing on your own phone
(`adb install app-release.apk`) or for other stores.

| | |
|---|---|
| Package name | `com.jape.browser` (permanent: it can never change once published) |
| Version | `1.1.0` (versionCode `2`). Raise `versionCode` in `app/build.gradle.kts` for every upload. |
| Target / min SDK | 36 (Android 16), which Play requires for new apps since 31 Aug 2026 / 26 (Android 8.0) |
| Signing | Upload key `keystore/jape-upload.jks`. Google re-signs the app for users (Play App Signing). |

---

## 1. Back up your upload key (do this first)

`android/keystore/jape-upload.jks` and `android/keystore/keystore.properties` (which holds its
password) are **not** in version control, and nobody else has a copy.

- Copy **both files** to at least two safe places, for example a password manager that stores
  files (1Password, Bitwarden) and an encrypted USB drive. Don't email them or put them in a public
  repo.
- If you lose the upload key **after** enrolling in Play App Signing, you can ask Google to reset
  it (Play Console → Test and release → App integrity → Upload key → Request upload key reset).
  That takes days, and you can't ship updates in the meantime.
- If the key leaks, request a reset in the same place.
- Key details: alias `jape-upload`, RSA 4096, valid 10,000 days (until 2054), PKCS12.
  SHA-256 fingerprint: run
  `~/.jape-toolchain/jdk-17/bin/keytool -list -v -keystore keystore/jape-upload.jks`
  (the password is in `keystore.properties`).

## 2. Developer account

1. Sign up at <https://play.google.com/console/signup>: a one-time **US$25** fee, identity
   verification (government ID), and a verified contact email and phone number.
2. Choose **personal** or **organization**. An organization account needs a D-U-N-S number but
   skips the testing requirement in step 6.

## 3. Create the app

Play Console → **Create app**:

- App name: **Jape**
- Default language: English (United States)
- App or game: **App**; Free or paid: **Free**
- Accept the declarations (Developer Program Policies, US export laws).

## 4. Store listing (Grow users → Store presence → Main store listing)

**App name:** Jape

**Short description** (80 characters max):

> Fast, private browser with ad & tracker blocking, HTTPS-Only and private tabs.

**Full description** (4,000 characters max):

> Jape is a fast, private and professional web browser. It's built on Android's Chromium engine (Android System WebView), so sites work the way they should, and it blocks the things that slow the web down and follow you around.
>
> PRIVATE BY DEFAULT
> • Built-in ad & tracker blocking, based on the EasyList and EasyPrivacy lists. See how many were blocked on each page, and turn blocking off for any site with one tap.
> • HTTPS-Only mode upgrades every site to a secure connection and warns you clearly before opening one that doesn't support it.
> • Third-party cookies are blocked.
> • Private tabs run in their own isolated storage profile. Their history isn't saved, and their cookies and site data are deleted when you close the last one. They're kept out of screenshots and the recent-apps screen.
> • Google Safe Browsing warns you about dangerous and deceptive sites.
> • No accounts, no analytics, no ads. Your history and bookmarks never leave your phone.
>
> BUILT FOR GETTING THINGS DONE
> • Address bar at the bottom, where your thumb is, with suggestions from your bookmarks and history.
> • Search shortcuts: type "yt lofi", "wiki Paris", "gh kotlin", "maps coffee" or "tr hola" to search YouTube, Wikipedia, GitHub, Google Maps or Google Translate directly — or add your own.
> • Choose your search engine: Google, DuckDuckGo, Bing, Brave Search, Ecosia, Startpage, Yahoo, Qwant or Mojeek.
> • Tab switcher with page previews; your tabs come back when you reopen Jape.
> • Bookmarks, searchable history, downloads, find in page, share, desktop site, adjustable text size, and dark pages.
>
> SECURE
> • Certificate errors are shown plainly, with no way to click past them.
> • Sites must ask before using your camera, microphone or location, and your answers are remembered per site and easy to change.
> • Links that try to open other apps ask you first.
>
> Jape is also available for Mac, Windows and Linux.

**Graphics** (in `android/store/` and `android/screenshots/`):

| Asset | Requirement | File |
|---|---|---|
| App icon | 512 × 512 PNG, 32-bit, full square | `store/icon-512.png` |
| Feature graphic | 1024 × 500 PNG/JPEG | `store/feature-graphic.png` |
| Phone screenshots | 2–8 images, 320–3840 px, long side at most 2× the short side | `screenshots/01-blocking.png` … `08-tab-groups.png` (1080 × 2138: real captures with the status and navigation bars cropped off to stay within 2:1) |
| 7" / 10" tablet screenshots | Optional, but needed to be featured on tablets | take on a tablet emulator if you want them |

Regenerate the icon and feature graphic with `python3 tools/make_store_graphics.py` (needs Pillow).

**Category:** Apps → **Communication** (where Chrome, Firefox and most browsers are listed).
**Tags:** Browser, Privacy, Productivity.
**Contact details:** an email address (required), and your website.
**Privacy policy URL:** `<website>/privacy.html` — the policy must be live at that address before
you submit. The same policy is built into the app (Settings → About Jape → Privacy policy); its text
is in `app/src/main/java/com/jape/browser/ui/screens/SettingsScreens.kt` (`PRIVACY_POLICY`). Set
`jape.websiteUrl=https://your-site` in `gradle.properties` so the app also links to it.

## 5. App content (Policy and programs → App content)

**Privacy policy:** the URL above.

**Ads:** **No**, the app doesn't contain ads.

**App access:** **All functionality is available without special access** (no login).

**Content rating** (IARC questionnaire):
- Category: **All other app types** (a utility / browser).
- Violence, sexuality, language, controlled substances, gambling: **No** to all — the app itself
  contains none of this.
- "Does the app allow users to interact or exchange content?" → **No** (no chat or sharing between users inside the app).
- "Does the app share the user's current physical location with other users?" → **No**.
- "Does the app allow users to purchase digital goods?" → **No**.
- **Unrestricted internet access / web browser:** answer **Yes** where asked whether the app
  provides access to the internet or is a web browser. Browsers usually end up rated **Teen / PEGI
  12 / USK 12**-ish or "Rated for 12+" because they can show any web content; that's expected.

**Target audience and content:** age groups **18 and over** (you may add 13–17). Do **not** select
any under-13 group: a general browser can't meet the Families policy. "Appeals to children?" →
**No**.

**News app:** No. **COVID-19 contact tracing:** No. **Government app:** No.
**Financial features:** "My app doesn't provide any financial features".
**Health:** No health features.

**Data safety** — these answers match what the app actually does (see `PRIVACY_POLICY` and the
code: no analytics/crash SDKs, no Jape servers):

- "Does your app collect or share any of the required user data types?" → **No**.
  - History, bookmarks, tabs, cookies, settings and permission choices are stored **only on the
    device**. Play's definition of "collect" is data sent *off* the device to you or a third party,
    so on-device storage isn't collection.
  - Pages, searches and downloads go to the websites and search engine the user chooses, as the
    user requests. Play treats data sent to a third party at the user's explicit request (like a
    browser loading a page) as exempt from "sharing".
  - Google Safe Browsing runs inside Android System WebView (a Google system component), not in
    Jape's code; Jape doesn't receive or send that data.
- If Play still asks:
  - "Is all of the user data collected by your app encrypted in transit?" → Yes (n/a).
  - "Do you provide a way for users to request that their data is deleted?" → Yes: everything is
    on the device; Settings → Clear browsing data, or uninstall.
- Security practices: no independent review (leave unchecked).

**Sensitive permissions** — Play may ask why the app requests these (Policy → App content →
Sensitive permissions, or during review):
- `CAMERA`, `RECORD_AUDIO`: for websites the user is using (video calls, voice search); requested
  at runtime only after the user allows a site.
- `ACCESS_FINE_LOCATION` / `ACCESS_COARSE_LOCATION`: for websites the user allows to see their
  location (maps, store finders). Foreground only, no background location.
- `WRITE_EXTERNAL_STORAGE` (Android 9 and older only): saving downloads.
None of these needs a special declaration form; there's no background location, SMS, call log,
`QUERY_ALL_PACKAGES` or `MANAGE_EXTERNAL_STORAGE`.

## 6. Testing before production (new personal accounts)

For **personal** developer accounts created after 13 Nov 2023, Google requires a **closed test with
at least 12 testers who stay opted in for at least 14 consecutive days** before you can apply for
production access. Testers who join and leave before 14 days don't count.

1. Test and release → Testing → **Closed testing** → Create track → **Create new release**.
2. Upload `app-release.aab`. On the first upload, accept **Play App Signing** (Google generates and
   holds the app signing key; your `jape-upload.jks` is the upload key).
3. Release name `1.1.0 (2)`; release notes, e.g. "First release of Jape for Android."
4. Testers: add an email list (Google accounts) or a Google Group with **12+ people**. Share the
   opt-in link with them; they must accept and install from Play.
5. Keep them opted in for **14 days**; ask them to actually use the app and send feedback.
6. Dashboard → **Apply for production access**, answer the questions about your testing, wait for
   review (usually up to 7 days).
7. Production → Create new release → upload the same or a newer AAB → roll out.

(Organization accounts can go straight to production, though an internal test first is still wise.)

## 7. Before every release

1. Bump `versionCode` (and `versionName`) in `app/build.gradle.kts`.
2. Optionally refresh the blocklist: `python3 tools/update_blocklist.py` (downloads the latest
   EasyList/EasyPrivacy).
3. Build and check:
   ```sh
   export JAVA_HOME=~/.jape-toolchain/jdk-17 ANDROID_HOME=~/Library/Android/sdk
   ./gradlew testReleaseUnitTest lint assembleRelease bundleRelease
   ~/Library/Android/sdk/build-tools/36.0.0/apksigner verify --print-certs app/build/outputs/apk/release/app-release.apk
   ```
4. Upload `app/build/outputs/bundle/release/app-release.aab`, plus
   `app/build/outputs/mapping/release/mapping.txt` (Play Console → the release → App bundle explorer
   → Downloads → ReTrace mapping file) so crash reports are readable. AGP includes it in the AAB
   automatically, so this is usually already done.

## 8. After launch

- Answer the **"Default browser"** question if Play's review asks: Jape declares itself a browser
  (http/https VIEW intent filter + `APP_BROWSER`) and asks for the role through Android's own
  prompt only when the user taps "Set as default".
- Keep the target SDK current: Google raises the requirement every August.
