import { BrowserWindow, type Session } from 'electron';
import { hostOf } from '../core/url';
import type { Profile } from './profile';
import type { RequestHeaders } from '../security/request-headers';
import {
  GOOGLE_ACCOUNTS_URL,
  GOOGLE_COOKIE_DOMAIN,
  GOOGLE_SIGN_IN_URL,
  findEmailInText,
  parseListAccounts,
  signInUserAgent,
} from './google-accounts';

export type SignInResult = { profile: Profile } | { error: string } | { cancelled: true };

/** Google sign-in for Jape: signs the web session in to Google, like Chrome's browser sign-in. */
export function createGoogleSignIn(webSession: Session, getParent: () => BrowserWindow | null, requestHeaders: RequestHeaders) {
  let signInWindow: BrowserWindow | null = null;
  let pending: Promise<SignInResult> | null = null;

  /** The Google account currently signed in to Jape's web session, if any. */
  async function currentAccount(): Promise<Profile | null> {
    try {
      const res = await webSession.fetch(GOOGLE_ACCOUNTS_URL, { credentials: 'include', cache: 'no-store' });
      return res.ok ? parseListAccounts(await res.text()) : null;
    } catch {
      return null; // offline, or Google changed the format
    }
  }

  async function clearCookies(): Promise<void> {
    const cookies = await webSession.cookies.get({});
    await Promise.all(
      cookies
        .filter((c) => GOOGLE_COOKIE_DOMAIN.test((c.domain ?? '').replace(/^\./, '')))
        .map((c) => webSession.cookies.remove(`https://${(c.domain ?? '').replace(/^\./, '')}${c.path ?? '/'}`, c.name).catch(() => {})),
    );
  }

  // The sign-in window says it's Firefox, so it mustn't send Chrome's client-hint headers.
  requestHeaders.add((details, headers) => {
    if (!details.url.startsWith('https://accounts.google.com/')) return;
    if (signInWindow && !signInWindow.isDestroyed() && details.webContentsId === signInWindow.webContents.id) {
      for (const key of Object.keys(headers)) if (/^sec-ch-ua/i.test(key)) delete headers[key];
    }
  });

  /**
   * Opens Google's own sign-in page in a window that shares the web session. Resolves when the
   * flow lands on My Account (signed in), fails, or the window is closed.
   */
  function signIn(): Promise<SignInResult> {
    if (signInWindow && pending) {
      signInWindow.focus();
      return pending;
    }
    pending = new Promise<SignInResult>((resolve) => {
      const win = new BrowserWindow({
        parent: getParent() ?? undefined,
        width: 480,
        height: 680,
        minWidth: 380,
        minHeight: 520,
        title: 'Sign in with Google',
        show: false,
        autoHideMenuBar: true,
        backgroundColor: '#ffffff',
        webPreferences: { session: webSession, sandbox: true, contextIsolation: true, nodeIntegration: false },
      });
      signInWindow = win;
      let done = false;
      const finish = (result: SignInResult) => {
        if (done) return;
        done = true;
        resolve(result);
        if (!win.isDestroyed()) win.close();
      };
      win.webContents.on('did-navigate', async (_e, url) => {
        if (done || hostOf(url) !== 'myaccount.google.com') return;
        let account = await currentAccount();
        if (!account) {
          const text = await win.webContents.executeJavaScript('document.body ? document.body.innerText : ""').catch(() => '');
          account = findEmailInText(String(text));
        }
        finish(account ? { profile: account } : { error: "Signed in, but Jape couldn't read your Google account. Please try again." });
      });
      win.webContents.on('did-fail-load', (_e, code, description, _url, isMainFrame) => {
        // -3 is ERR_ABORTED: a redirect replaced the load, which is normal during sign-in.
        if (isMainFrame && code !== -3) finish({ error: `Couldn't reach Google (${description}). Check your connection and try again.` });
      });
      win.once('ready-to-show', () => win.show());
      win.on('closed', () => {
        signInWindow = null;
        pending = null;
        finish({ cancelled: true });
      });
      win.webContents.setUserAgent(signInUserAgent(process.platform));
      win.loadURL(GOOGLE_SIGN_IN_URL);
    });
    return pending;
  }

  return { signIn, currentAccount, clearCookies, isSignInWindow: (id: number) => signInWindow?.webContents.id === id };
}
