// How the React workspaces talk to the rest of Jape.
//  - invoke(): calls a main-process handler (channels dev:*, biz:*, ai:* only; see preload.ts).
//  - browser(): asks the browser UI (src/ui/features.js → window.japeBrowser) about tabs.

export interface TabInfo {
  id: number;
  title: string;
  url: string;
  awake?: boolean;
  private?: boolean;
  /** Only on activeTab(): the page's webContents id (main-process tools) and its session. */
  wcId?: number | null;
  partition?: string;
  /** openTabs(): whether this is the tab on screen, playing sound, and when it was last used. */
  active?: boolean;
  audible?: boolean;
  lastActive?: number;
  /** Only on activeTab(): ads & trackers blocked on this page so far. */
  blocked?: number;
}

export interface BrowserBridge {
  activeTab(): TabInfo | null;
  openTabs(): TabInfo[];
  /** Reads a tab's visible text. Only call this after the user chose that tab. */
  readTab(id: number): Promise<{ title: string; url: string; text: string }>;
  openUrl(url: string, opts?: { newTab?: boolean }): void;
  /** Opens pages as tabs (asleep until viewed, except the first); returns how many opened. */
  openUrls(urls: string[]): number;
  toast(message: string): void;
  /** Tells the sidebar which section is showing (highlights Projects vs Business). */
  setSection(section: string | null): void;
  /** The active tab's page: URL, title and full HTML (for Reader view). Throws if no page is showing. */
  getActivePageHtml(): Promise<{ url: string; title: string; html: string }>;
  /** A PNG of the visible part of the active page. */
  captureActivePage(): Promise<{ dataUrl: string; width: number; height: number; url: string; title: string }>;
  /** Puts a tab to sleep (not the active one); it reloads when opened. */
  sleepTab(id: number): void;
  /** Sleeps all tabs except the active one and ones playing sound; returns how many. */
  sleepInactiveTabs(): number;
  /** Switches to a tab (closing any workspace). */
  activateTab(id: number): void;
  /** Jape's settings, and a way to change them (keeps the browser UI in sync). */
  settings(): Record<string, unknown>;
  setSetting(patch: Record<string, unknown>): Promise<Record<string, unknown>>;
  /** Re-reads bookmarks and history into the browser UI (after an import). */
  reloadData(): Promise<void>;
}

export interface WorkspaceProps {
  /** Section to show, e.g. 'projects', when opened from the sidebar; null = the default. */
  section: string | null;
  /** Changes every time the workspace is opened, so it can re-apply `section`. */
  nonce: number;
}

declare global {
  interface Window {
    japeApi: { invoke(channel: string, ...args: unknown[]): Promise<unknown>; on(channel: string, cb: (payload: unknown) => void): () => void };
    japeBrowser: BrowserBridge;
    japeWorkspaces?: { show(name: string, section: string | null): void; hide(): void };
  }
}

export const invoke = <T,>(channel: string, ...args: unknown[]): Promise<T> => window.japeApi.invoke(channel, ...args) as Promise<T>;
export const browser = (): BrowserBridge => window.japeBrowser;
/** Listens for events pushed by the main process; returns an unsubscribe function. */
export const onEvent = <T,>(channel: string, cb: (payload: T) => void): (() => void) => window.japeApi.on(channel, cb as (p: unknown) => void);
