import path from 'node:path';
import { clipboard, net, type Session, type WebContents } from 'electron';
import type { UiIpc } from '../core/ui-ipc';
import type { KeyValueStore } from '../database/kv';
import type { WebSessions } from '../browser/web-sessions';
import type { BookmarksStore } from '../bookmarks/bookmarks-store';
import type { HistoryStore } from '../history/history-store';
import { secretsCipher } from '../security/secrets';
import { importFromChrome } from './chrome/chrome-import';
import { chromeDataDir, listChromeProfiles } from './chrome/chrome-profiles';
import { readChromeSafeStoragePassword } from './chrome/keychain';
import { createCheckup } from './checkup';
import { createOfferBook } from './offers';
import { installPageBridge } from './page-bridge';
import type { ImportChoice, SaveOffer } from './types';
import { createVault, VaultError } from './vault';

/** A copied password is removed from the clipboard after this long (if it's still there). */
const CLIPBOARD_CLEAR_MS = 45 * 1000;
const PRELOAD_ID = 'jape-passwords';

/**
 * Main-process side of the password manager and Chrome import (channels pw:*).
 *
 * Passwords live only in the main process: the vault is encrypted with safeStorage (Keychain) in
 * the kv store; web pages get a password only for their own exact origin (page-bridge.ts); the UI
 * gets one only when the user asks to reveal or copy it.
 */
export function registerPasswordsIpc(
  ipc: UiIpc,
  deps: { kv: KeyValueStore; sessions: WebSessions; ui: () => WebContents | null; bookmarks: BookmarksStore; history: HistoryStore },
): void {
  const vault = createVault(deps.kv, secretsCipher);
  const offers = createOfferBook();
  const send = (channel: string, payload?: unknown) => deps.ui()?.send(channel, payload);
  const changed = () => send('pw:changed');

  // Private windows never touch the vault: no preload there, and the bridge rejects them anyway.
  const privateSessions = new WeakSet<Session>();
  deps.sessions.onSession((ses, { isPrivate }) => {
    if (isPrivate) {
      privateSessions.add(ses);
      return;
    }
    const script = { type: 'frame' as const, id: PRELOAD_ID, filePath: path.join(__dirname, 'webview-preload.js') };
    try {
      // Only where Jape captures and fills (https, local http); main checks the origin again.
      ses.registerPreloadScript({ ...script, matches: ['https://*/*', 'http://localhost/*', 'http://127.0.0.1/*'] });
    } catch {
      ses.registerPreloadScript(script);
    }
  });

  const filledNotes = new Map<string, number>();
  const bridge = installPageBridge({
    sessions: deps.sessions,
    isPrivate: (ses) => privateSessions.has(ses),
    vault,
    async onLogin(s) {
      if (!(await vault.available())) return;
      const verdict = await vault.classify(s.origin, s.username, s.password);
      if (verdict.kind === 'never') return;
      if (verdict.kind === 'same') {
        await vault.markUsed(verdict.id);
        changed();
        return;
      }
      const kind = verdict.kind === 'update' ? 'update' : 'save';
      const { id, expiresIn } = offers.add({ kind, origin: s.origin, username: s.username, password: s.password });
      const offer: SaveOffer = { id, kind, origin: s.origin, username: s.username, expiresIn };
      send('pw:offer', offer);
    },
    onFilledOneOfMany(origin, username, count) {
      // Tell the user once in a while, not on every page load.
      const last = filledNotes.get(origin) ?? 0;
      if (Date.now() - last < 5 * 60 * 1000) return;
      filledNotes.set(origin, Date.now());
      send('pw:filled', { origin, username, count });
    },
  });

  // Validation errors reach the UI with their message; anything unexpected is logged and reported
  // generically so internals don't leak into the interface.
  const handle = (channel: string, fn: (...args: unknown[]) => unknown) =>
    ipc.handle(channel, async (...args: unknown[]) => {
      try {
        return await fn(...args);
      } catch (err) {
        if (err instanceof VaultError) throw new Error(err.message);
        console.error(`[${channel}]`, err);
        throw new Error('Something went wrong. Please try again.');
      }
    });
  const mutate = (fn: (...args: unknown[]) => unknown) => async (...args: unknown[]) => {
    const result = await fn(...args);
    changed();
    return result;
  };

  handle('pw:state', () => vault.state());
  handle('pw:reveal', (id) => vault.reveal(id));
  handle('pw:copyPassword', async (id) => {
    const password = await vault.reveal(id);
    await clipboard.writeText(password);
    setTimeout(async () => {
      try {
        if ((await clipboard.readText()) === password) clipboard.clear();
      } catch {
        // clipboard unavailable: nothing to clear
      }
    }, CLIPBOARD_CLEAR_MS);
    return { clearsInSeconds: CLIPBOARD_CLEAR_MS / 1000 };
  });
  handle('pw:add', mutate((input) => vault.add(input)));
  handle('pw:update', mutate((id, patch) => vault.update(id, patch)));
  handle('pw:remove', mutate((id) => vault.remove(id)));
  handle('pw:removeNever', mutate((origin) => vault.removeNever(origin)));
  handle('pw:fillOnPage', async (id) => {
    const login = await vault.get(id);
    if (!login) throw new VaultError('That password no longer exists.');
    return { ok: bridge.fillOnPage(login) };
  });

  // Answers to the "Save password?" prompt.
  handle('pw:offerSave', async (id, username) => {
    const offer = offers.take(id);
    if (!offer) throw new VaultError('This prompt expired. Sign in again to save the password.');
    const name = typeof username === 'string' ? username : offer.username;
    const saved = await vault.upsert(offer.origin, name, offer.password);
    changed();
    return saved;
  });
  handle('pw:offerNever', async (id) => {
    const offer = offers.take(id);
    if (!offer) return false;
    await vault.addNever(offer.origin);
    changed();
    return true;
  });
  handle('pw:offerDismiss', (id) => !!offers.take(id));

  // Password Checkup. Weak and reused are computed here from the vault; only counts and per-login
  // issue labels go to the UI. The leak check sends only 5-character SHA-1 prefixes (checkup.ts).
  const checkup = createCheckup({
    logins: () => vault.all(),
    kv: deps.kv,
    cipher: secretsCipher,
    fetch: (url, init) => net.fetch(url, { ...init, credentials: 'omit', cache: 'no-store', redirect: 'error' }),
  });
  handle('pw:checkup', () => checkup.summary());
  handle('pw:checkupDetails', () => checkup.details());
  handle('pw:checkLeaks', async () => {
    const result = await checkup.checkLeaks((progress) => send('pw:checkupProgress', progress));
    changed();
    return result;
  });

  // Import from Chrome.
  let importing = false;
  handle('pw:chromeProfiles', () => listChromeProfiles(chromeDataDir()));
  handle('pw:importChrome', async (input) => {
    const c = (input ?? {}) as Record<string, unknown>;
    const choice: ImportChoice = { profile: String(c.profile ?? ''), bookmarks: c.bookmarks === true, history: c.history === true, passwords: c.passwords === true };
    if (!choice.bookmarks && !choice.history && !choice.passwords) throw new VaultError('Choose what to import.');
    // The profile must be one we detected: never a path from the UI.
    const { dataDir, profiles } = listChromeProfiles(chromeDataDir());
    const profile = profiles.find((p) => p.dir === choice.profile);
    if (!dataDir || !profile) throw new VaultError("That Chrome profile wasn't found. Refresh the list and try again.");
    if (importing) throw new VaultError('An import is already running.');
    importing = true;
    try {
      const result = await importFromChrome(choice, {
        profileDir: path.join(dataDir, profile.dir),
        bookmarks: deps.bookmarks,
        history: deps.history,
        saveLogins: (await vault.available()) ? (logins, never) => vault.importLogins(logins, never) : null,
        keychainPassword: readChromeSafeStoragePassword,
        onStep: (step) => send('pw:importProgress', { step }),
      });
      if (result.passwords) changed();
      return result;
    } finally {
      importing = false;
    }
  });
}
