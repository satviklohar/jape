// Finds Chrome profiles in Chrome's data directory: folders named "Default" or "Profile N", with
// display names from the "Local State" file.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ChromeProfile, ChromeProfiles } from '../types';

export const PROFILE_DIR_RE = /^(Default|Profile [1-9]\d{0,3})$/;
export const FILES = { bookmarks: 'Bookmarks', history: 'History', passwords: 'Login Data' } as const;

export const chromeDataDir = (home = os.homedir()) => path.join(home, 'Library', 'Application Support', 'Google', 'Chrome');

const isFile = (p: string) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

function readInfoCache(dataDir: string): Record<string, Record<string, unknown>> {
  try {
    const state = JSON.parse(fs.readFileSync(path.join(dataDir, 'Local State'), 'utf8'));
    const cache = state?.profile?.info_cache;
    return cache && typeof cache === 'object' ? cache : {};
  } catch {
    return {};
  }
}

const profileOrder = (dir: string) => (dir === 'Default' ? 0 : Number(dir.slice(8)));

export function listChromeProfiles(dataDir: string): ChromeProfiles {
  let entries: string[];
  try {
    entries = fs.readdirSync(dataDir);
  } catch {
    return { dataDir: null, profiles: [] };
  }
  const info = readInfoCache(dataDir);
  const dirs = new Set([...entries, ...Object.keys(info)].filter((d) => PROFILE_DIR_RE.test(d)));
  const profiles: ChromeProfile[] = [];
  for (const dir of dirs) {
    const full = path.join(dataDir, dir);
    const has = {
      bookmarks: isFile(path.join(full, FILES.bookmarks)),
      history: isFile(path.join(full, FILES.history)),
      passwords: isFile(path.join(full, FILES.passwords)),
    };
    if (!has.bookmarks && !has.history && !has.passwords) continue;
    const meta = info[dir] ?? {};
    const name = typeof meta.name === 'string' && meta.name.trim() ? meta.name.trim().slice(0, 100) : dir;
    const email = typeof meta.user_name === 'string' && meta.user_name.includes('@') ? meta.user_name.slice(0, 200) : null;
    profiles.push({ dir, name, email, has });
  }
  profiles.sort((a, b) => profileOrder(a.dir) - profileOrder(b.dir));
  return { dataDir, profiles };
}
