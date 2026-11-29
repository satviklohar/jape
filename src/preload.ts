import { contextBridge, ipcRenderer } from 'electron';

// The only bridge between Jape's UI and the main process (handlers live in core/ipc.ts).
// Web pages never get this: they run in <webview>s with no preload at all.

const on =
  (channel: string) =>
  (callback: (...args: unknown[]) => void): void => {
    ipcRenderer.on(channel, (_event, ...args) => callback(...args));
  };

contextBridge.exposeInMainWorld('jape', {
  getStore: () => ipcRenderer.invoke('store:get'),
  signIn: (email: string) => ipcRenderer.invoke('profile:set', email),
  signOut: () => ipcRenderer.invoke('profile:clear'),
  signInWithGoogle: () => ipcRenderer.invoke('google:signIn'),
  currentGoogleAccount: () => ipcRenderer.invoke('google:current'),
  useCurrentGoogleAccount: () => ipcRenderer.invoke('google:useCurrent'),
  addBookmark: (bookmark: unknown) => ipcRenderer.invoke('bookmarks:add', bookmark),
  removeBookmark: (url: string) => ipcRenderer.invoke('bookmarks:remove', url),
  visit: (entry: unknown) => ipcRenderer.send('history:visit', entry),
  getHistory: () => ipcRenderer.invoke('history:get'),
  removeHistory: (visitedAt: number) => ipcRenderer.invoke('history:remove', visitedAt),
  clearHistory: () => ipcRenderer.invoke('history:clear'),
  setNote: (host: string, text: string) => ipcRenderer.send('notes:set', host, text),
  tickTime: (host: string, seconds: number) => ipcRenderer.invoke('time:tick', host, seconds),
  saveSession: (data: unknown) => ipcRenderer.send('session:save', data),
  saveSpaces: (data: unknown) => ipcRenderer.invoke('spaces:save', data),
  setSettings: (patch: unknown) => ipcRenderer.invoke('settings:set', patch),
  downloadAction: (id: number, action: string) => ipcRenderer.invoke('download:action', id, action),
  listDownloads: () => ipcRenderer.invoke('download:list'),
  clearDownloads: () => ipcRenderer.invoke('download:clear'),
  openDownloadsFolder: () => ipcRenderer.invoke('download:openFolder'),
  downloadIcon: (id: number) => ipcRenderer.invoke('download:icon', id),
  dragDownload: (id: number) => ipcRenderer.send('download:drag', id),
  showTabMenu: (tab: unknown) => ipcRenderer.send('tab:menu', tab),
  listIdentities: () => ipcRenderer.invoke('identities:list'),
  saveIdentity: (identity: unknown) => ipcRenderer.invoke('identities:save', identity),
  deleteIdentity: (id: string) => ipcRenderer.invoke('identities:delete', id),
  endPrivate: (partition: string) => ipcRenderer.invoke('private:end', partition),
  defaultBrowserStatus: () => ipcRenderer.invoke('browser:defaultStatus'),
  makeDefaultBrowser: () => ipcRenderer.invoke('browser:makeDefault'),

  onCommand: on('command'),
  onTabCommand: on('tab-command'),
  onOpenTab: on('open-tab'),
  onDownload: on('download'),
  onShowDownloads: on('download:show'),
  onBlocked: on('blocked'),
  onPeek: on('peek'),
});

// Calls for the React workspaces: only channels of the feature modules (developer/, business/,
// ai/) can be reached, and the main process still checks the sender.
const WORKSPACE_CHANNEL = /^(dev|biz|ai|pw|tools|focus|panels|sec|perf|media|dl|search):[A-Za-z]+$/;
contextBridge.exposeInMainWorld('japeApi', {
  invoke: (channel: string, ...args: unknown[]) =>
    WORKSPACE_CHANNEL.test(channel) ? ipcRenderer.invoke(channel, ...args) : Promise.reject(new Error(`Unknown channel ${channel}`)),
  /** Subscribes to events the main process pushes (e.g. 'ai:event'); returns an unsubscribe function. */
  on: (channel: string, callback: (payload: unknown) => void) => {
    if (!WORKSPACE_CHANNEL.test(channel)) throw new Error(`Unknown channel ${channel}`);
    const listener = (_event: unknown, payload: unknown) => callback(payload);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },
});
