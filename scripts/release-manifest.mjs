// For local builds. Published releases use scripts/site-manifest.mjs instead (run by GitHub Actions).
// Writes website/downloads/downloads.json (name, size, SHA-256) for the finished installers — the
// download page shows only what is listed there, so it never links to a missing file.
// Usage: npm run release:manifest                 copies the installers into website/downloads/
//        RELEASE_BASE_URL=https://github.com/<owner>/<repo>/releases/download/v<version> npm run release:manifest
//                                                 links to files uploaded there instead (nothing copied)
// The Android APK is small, so it is always copied into website/downloads/ (and committed with the
// site); the website also shows the Google Play badge (see website/main.js).
import { createHash } from 'node:crypto';
import { copyFileSync, createReadStream, existsSync, mkdirSync, statSync, writeFileSync, readFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const out = path.join(root, 'website', 'downloads');
const baseUrl = (process.env.RELEASE_BASE_URL || '').replace(/\/+$/, '');
if (baseUrl && !/^https:\/\//.test(baseUrl)) throw new Error('RELEASE_BASE_URL must start with https://');
mkdirSync(out, { recursive: true });
const gradle = readFileSync(path.join(root, 'android', 'app', 'build.gradle.kts'), 'utf8');
const androidVersion = (gradle.match(/versionName\s*=\s*"([^"]+)"/) || [])[1] || version;

const candidates = [
  { platform: 'mac', arch: 'arm64', kind: 'dmg', src: `dist/Jape-${version}-arm64.dmg` },
  { platform: 'mac', arch: 'x64', kind: 'dmg', src: `dist/Jape-${version}-x64.dmg` },
  { platform: 'windows', arch: 'x64', kind: 'exe', src: `dist/Jape-${version}-x64-setup.exe` },
  { platform: 'linux', arch: 'x64', kind: 'appimage', src: `dist/Jape-${version}-x64.AppImage` },
  { platform: 'android', arch: 'universal', kind: 'apk', src: 'android/app/build/outputs/apk/release/app-release.apk', file: `Jape-Android-${androidVersion}.apk`, version: androidVersion, local: true },
];

const sha256 = (file) =>
  new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(file).on('data', (d) => hash.update(d)).on('end', () => resolve(hash.digest('hex'))).on('error', reject);
  });

const files = [];
for (const c of candidates) {
  const src = path.join(root, c.src);
  if (!existsSync(src)) {
    console.log(`skip  ${c.src} (not built)`);
    continue;
  }
  const name = c.file ?? path.basename(src);
  const remote = baseUrl && !c.local;
  if (!remote) copyFileSync(src, path.join(out, name));
  const file = remote ? `${baseUrl}/${encodeURIComponent(name)}` : name;
  const entry = { platform: c.platform, arch: c.arch, kind: c.kind, file, size: statSync(src).size, sha256: await sha256(src) };
  if (c.version && c.version !== version) entry.version = c.version;
  files.push(entry);
  console.log(`add   ${name}  ${(entry.size / 1e6).toFixed(1)} MB  ${entry.sha256.slice(0, 12)}…`);
}
const manifest = { version, date: new Date().toISOString().slice(0, 10), files };
writeFileSync(path.join(out, 'downloads.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`wrote website/downloads/downloads.json (${files.length} files)`);
