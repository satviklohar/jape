import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';

// Marks a finished download with macOS's quarantine attribute (com.apple.quarantine), like Safari
// and Chrome do. That attribute is what makes Gatekeeper check an app, installer or disk image —
// signature, notarization — the first time it is opened. Files that already carry one are left as
// they are. Scripts run from Terminal are not checked by Gatekeeper either way.

const XATTR = '/usr/bin/xattr';
const ATTR = 'com.apple.quarantine';

/** The attribute's value: flags;hex time;agent;event id ("0081" = downloaded from the web). */
export const quarantineValue = (now = Date.now(), agent = 'Jape'): string =>
  `0081;${Math.floor(now / 1000).toString(16)};${agent};${randomUUID().toUpperCase()}`;

export function quarantineFile(file: string, done: (ok: boolean) => void = () => {}): void {
  if (process.platform !== 'darwin' || !file) return done(false);
  execFile(XATTR, ['-p', ATTR, file], (missing) => {
    if (!missing) return done(true); // already quarantined
    execFile(XATTR, ['-w', ATTR, quarantineValue(), file], (err) => done(!err));
  });
}
