// Writes website/downloads/downloads.json from a published GitHub Release, so the website only ever
// links to installers that really exist. Run by .github/workflows/pages.yml before each deploy.
//
//   node scripts/site-manifest.mjs                 latest release of $GITHUB_REPOSITORY (default satviklohar/jape)
//   node scripts/site-manifest.mjs --tag v1.0.0    a specific release
//
// GITHUB_TOKEN (optional) raises the API rate limit. Sizes come from the release; SHA-256 checksums
// from the release's SHA256SUMS.txt (written by the release workflow). If there is no published
// release yet, the list keeps only the Android APK that is committed with the website.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');
const site = path.join(root, 'website');
const out = path.join(site, 'downloads', 'downloads.json');
const repo = process.env.GITHUB_REPOSITORY || 'satviklohar/jape';
const args = process.argv.slice(2);
const tagArg = args.includes('--tag') ? args[args.indexOf('--tag') + 1] : '';
const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'jape-site-manifest' };
if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

/** Which installer an asset is, by its file name (see "artifactName" in package.json). */
export function classify(name) {
  if (/-arm64\.dmg$/i.test(name)) return { platform: 'mac', arch: 'arm64', kind: 'dmg' };
  if (/-x64\.dmg$/i.test(name)) return { platform: 'mac', arch: 'x64', kind: 'dmg' };
  if (/-x64-setup\.exe$/i.test(name)) return { platform: 'windows', arch: 'x64', kind: 'exe' };
  if (/-arm64-setup\.exe$/i.test(name)) return { platform: 'windows', arch: 'arm64', kind: 'exe' };
  if (/-x64\.AppImage$/i.test(name)) return { platform: 'linux', arch: 'x64', kind: 'appimage' };
  if (/^Jape-Android-.*\.apk$/i.test(name)) return { platform: 'android', arch: 'universal', kind: 'apk' };
  return null;
}

/** "abc…  file" lines (sha256sum format) → Map(file → hash). */
export function parseSums(text) {
  const sums = new Map();
  for (const line of text.split('\n')) {
    const m = line.trim().match(/^([0-9a-f]{64})\s+\*?(.+)$/i);
    if (m) sums.set(m[2].trim(), m[1].toLowerCase());
  }
  return sums;
}

async function getJson(url) {
  const res = await fetch(url, { headers });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

/** The APK committed with the website (served by the site itself), if there is one. */
function localApk() {
  const dir = path.join(site, 'downloads');
  const name = existsSync(dir) ? readdirSync(dir).filter((f) => /^Jape-Android-.*\.apk$/.test(f)).sort().pop() : null;
  if (!name) return null;
  const data = readFileSync(path.join(dir, name));
  const version = (name.match(/^Jape-Android-(.+)\.apk$/) || [])[1];
  return { platform: 'android', arch: 'universal', kind: 'apk', file: name, size: data.length, sha256: createHash('sha256').update(data).digest('hex'), version };
}

async function main() {
  const release = await getJson(`https://api.github.com/repos/${repo}/releases/${tagArg ? `tags/${tagArg}` : 'latest'}`);
  const files = [];
  let version = null;
  let date = new Date().toISOString().slice(0, 10);
  let tag = null;
  if (release && !release.draft) {
    tag = release.tag_name;
    version = tag.replace(/^v/, '');
    date = (release.published_at || release.created_at || '').slice(0, 10) || date;
    const sumsAsset = release.assets.find((a) => a.name === 'SHA256SUMS.txt');
    let sums = new Map();
    if (sumsAsset) {
      const res = await fetch(sumsAsset.browser_download_url, { headers: { 'User-Agent': headers['User-Agent'] } });
      if (res.ok) sums = parseSums(await res.text());
    }
    for (const a of release.assets) {
      const kind = classify(a.name);
      if (!kind || a.state !== 'uploaded' || !a.size) continue;
      // GitHub also reports its own digest ("sha256:…"); prefer the release's SHA256SUMS.txt.
      const sha256 = sums.get(a.name) || (typeof a.digest === 'string' && a.digest.startsWith('sha256:') ? a.digest.slice(7) : undefined);
      const entry = { ...kind, file: a.browser_download_url, size: a.size, sha256 };
      if (kind.platform === 'android') entry.version = (a.name.match(/^Jape-Android-(.+)\.apk$/i) || [])[1];
      files.push(entry);
    }
    console.log(`release ${tag}: ${files.length} installer(s)`);
  } else {
    console.log(`no published release for ${repo}${tagArg ? ` (${tagArg})` : ''}: listing only what the website hosts itself`);
  }
  // The website hosts the APK too; use it when the release doesn't have one.
  if (!files.some((f) => f.platform === 'android')) {
    const apk = localApk();
    if (apk) files.push(apk);
  }
  if (!version) version = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  const manifest = { version, date, repo, ...(tag ? { tag } : {}), files };
  writeFileSync(out, JSON.stringify(manifest, null, 2) + '\n');
  for (const f of files) console.log(`  ${f.platform.padEnd(8)} ${f.arch.padEnd(9)} ${(f.size / 1e6).toFixed(1).padStart(6)} MB  ${path.basename(f.file)}`);
  console.log('wrote', path.relative(root, out));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
