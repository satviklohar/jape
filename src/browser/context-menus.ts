import { BrowserWindow, clipboard, Menu, type ContextMenuParams, type MenuItemConstructorOptions, type WebContents } from 'electron';
import { isWebUrl } from '../core/url';

export interface TabMenuTarget {
  id: number;
  url: string;
  pinned: boolean;
  muted: boolean;
}

/** Right-click menu on a tab in the sidebar. Choices are sent back to the UI as tab commands. */
export function showTabMenu(sender: WebContents, input: unknown): void {
  const tab = (input ?? {}) as Partial<TabMenuTarget>;
  const send = (command: string) => sender.send('tab-command', command, tab.id);
  const url = String(tab.url ?? '');
  Menu.buildFromTemplate([
    { label: 'New Tab', click: () => send('new') },
    { type: 'separator' },
    { label: tab.pinned ? 'Unpin Tab' : 'Pin Tab', click: () => send('pin') },
    { label: 'Duplicate Tab', click: () => send('duplicate') },
    { label: 'Open in Split View', enabled: isWebUrl(url), click: () => send('split') },
    { label: tab.muted ? 'Unmute Tab' : 'Mute Tab', click: () => send('mute') },
    { label: 'Copy Link', enabled: isWebUrl(url), click: () => clipboard.writeText(url) },
    { type: 'separator' },
    { label: 'Close Tab', click: () => send('close') },
    { label: 'Close Other Tabs', click: () => send('closeOthers') },
    { label: 'Close Tabs Below', click: () => send('closeBelow') },
  ]).popup({ window: BrowserWindow.fromWebContents(sender) ?? undefined });
}

/** Right-click menu inside a web page. */
export function showPageMenu(contents: WebContents, params: ContextMenuParams, ui: () => BrowserWindow | null): void {
  const toUi = (payload: { url?: string; search?: string; background?: boolean }) => ui()?.webContents.send('open-tab', payload);
  const nav = contents.navigationHistory;
  const template: MenuItemConstructorOptions[] = [];
  if (params.linkURL && isWebUrl(params.linkURL)) {
    template.push(
      { label: 'Open Link in New Tab', click: () => toUi({ url: params.linkURL, background: true }) },
      { label: 'Peek Link', click: () => ui()?.webContents.send('peek', { url: params.linkURL }) },
      { label: 'Copy Link Address', click: () => clipboard.writeText(params.linkURL) },
      { type: 'separator' },
    );
  }
  if (params.mediaType === 'image' && params.srcURL) {
    template.push(
      { label: 'Open Image in New Tab', click: () => toUi({ url: params.srcURL, background: true }) },
      { label: 'Copy Image', click: () => contents.copyImageAt(params.x, params.y) },
      { label: 'Save Image', click: () => contents.downloadURL(params.srcURL) },
      { type: 'separator' },
    );
  }
  if (params.isEditable && params.misspelledWord) {
    // Spelling: up to five suggestions, then "Add to Dictionary".
    const suggestions = params.dictionarySuggestions.slice(0, 5);
    if (suggestions.length) for (const word of suggestions) template.push({ label: word, click: () => contents.replaceMisspelling(word) });
    else template.push({ label: 'No spelling suggestions', enabled: false });
    template.push(
      { label: `Add “${params.misspelledWord}” to Dictionary`, click: () => contents.session.addWordToSpellCheckerDictionary(params.misspelledWord) },
      { type: 'separator' },
    );
  }
  if (params.isEditable) {
    template.push({ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }, { type: 'separator' });
  } else if (params.selectionText.trim()) {
    const text = params.selectionText.trim();
    const short = text.length > 30 ? `${text.slice(0, 30)}…` : text;
    template.push({ role: 'copy' }, { label: `Search the Web for “${short}”`, click: () => toUi({ search: text }) }, { type: 'separator' });
  }
  template.push(
    { label: 'Back', enabled: nav.canGoBack(), click: () => nav.goBack() },
    { label: 'Forward', enabled: nav.canGoForward(), click: () => nav.goForward() },
    { label: 'Reload', click: () => contents.reload() },
    { type: 'separator' },
    { label: 'Inspect', click: () => contents.inspectElement(params.x, params.y) },
  );
  Menu.buildFromTemplate(template).popup({ window: ui() ?? undefined });
}
