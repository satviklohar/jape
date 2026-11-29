import { app, type WebContents } from 'electron';
import type { UiIpc } from '../core/ui-ipc';
import { isWebUrl } from '../core/url';

/**
 * Jape as the default browser: links clicked in other apps arrive as 'open-url' (macOS) or as a
 * command-line argument (Windows/Linux, via a second launch). They're queued until the UI is ready,
 * then opened as tabs. Call before app 'ready' so a link that launched Jape isn't missed.
 */
export function setUpDefaultBrowser(opts: { ui: () => WebContents | null; focus: () => void }) {
  const pending: string[] = [];
  let ready = false;

  const open = (url: string) => {
    if (!isWebUrl(url)) return;
    const ui = opts.ui();
    if (ready && ui) {
      ui.send('open-tab', { url });
      opts.focus();
    } else {
      pending.push(url);
    }
  };
  const fromArgv = (argv: string[]) => argv.filter((a) => isWebUrl(a)).forEach(open);

  app.on('open-url', (event, url) => {
    event.preventDefault();
    open(url);
  });
  app.on('second-instance', (_event, argv) => fromArgv(argv));
  fromArgv(process.argv.slice(1));

  return {
    /** The UI has loaded: open anything that arrived before it. */
    uiReady(): void {
      ready = true;
      for (const url of pending.splice(0)) open(url);
    },
    registerIpc(ipc: UiIpc): void {
      const status = () => ({
        isDefault: app.isDefaultProtocolClient('https') && app.isDefaultProtocolClient('http'),
        // A development build would register the generic Electron app, so only packaged Jape may.
        canSet: app.isPackaged,
      });
      ipc.handle('browser:defaultStatus', status);
      // macOS asks the user to confirm ("Use Jape or keep Safari?"), so the answer may come later.
      ipc.handle('browser:makeDefault', () => {
        if (app.isPackaged) {
          app.setAsDefaultProtocolClient('http');
          app.setAsDefaultProtocolClient('https');
        }
        return status();
      });
    },
  };
}
