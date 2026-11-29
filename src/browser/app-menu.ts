import { Menu, type MenuItemConstructorOptions } from 'electron';

/**
 * The application menu. Most items send a command name to the UI (see COMMANDS in ui/app.js), so
 * shortcuts work even while a web page has keyboard focus.
 */
export function buildAppMenu(send: (command: string) => void): void {
  const isMac = process.platform === 'darwin';
  const item = (label: string, accelerator: string | null, command: string, extra: MenuItemConstructorOptions = {}): MenuItemConstructorOptions => ({
    label,
    accelerator: accelerator ?? undefined,
    click: () => send(command),
    ...extra,
  });
  const hidden: MenuItemConstructorOptions = { visible: false, acceleratorWorksWhenHidden: true };

  const template: MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: 'appMenu' } as MenuItemConstructorOptions] : []),
    {
      label: 'File',
      submenu: [
        item('New Tab', 'CmdOrCtrl+T', 'newTab'),
        item('New Private Tab', 'CmdOrCtrl+Shift+N', 'newPrivateTab'),
        item('Reopen Closed Tab', 'CmdOrCtrl+Shift+T', 'reopenTab'),
        item('Open Location…', 'CmdOrCtrl+L', 'focusAddress'),
        { type: 'separator' },
        item('Close Tab', 'CmdOrCtrl+W', 'closeTab'),
        { label: 'Close Window', accelerator: 'CmdOrCtrl+Shift+W', role: 'close' },
        { type: 'separator' },
        item('Sign Out', null, 'signOut'),
        ...(isMac ? [] : [{ type: 'separator' } as MenuItemConstructorOptions, { role: 'quit' } as MenuItemConstructorOptions]),
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
        { type: 'separator' },
        item('Find…', 'CmdOrCtrl+F', 'find'),
        item('Find Next', 'CmdOrCtrl+G', 'findNext'),
        item('Find Previous', 'CmdOrCtrl+Shift+G', 'findPrev'),
      ],
    },
    {
      label: 'View',
      submenu: [
        item('Command Bar', 'CmdOrCtrl+K', 'commandBar'),
        item('Toggle Sidebar', 'CmdOrCtrl+S', 'toggleSidebar'),
        item('Focus Mode', 'CmdOrCtrl+Shift+F', 'focusMode'),
        item('Split View', 'CmdOrCtrl+\\', 'splitView'),
        item('Reader View', 'CmdOrCtrl+Alt+R', 'readerView'),
        item('Web Panels', 'CmdOrCtrl+Alt+P', 'webPanels'),
        item('Toggle Dark Mode', 'CmdOrCtrl+Shift+D', 'toggleTheme'),
        { type: 'separator' },
        item('Reload Page', 'CmdOrCtrl+R', 'reload'),
        item('Hard Reload', 'CmdOrCtrl+Shift+R', 'hardReload'),
        { type: 'separator' },
        item('Zoom In', 'CmdOrCtrl+=', 'zoomIn'),
        item('Zoom In', 'CmdOrCtrl+Plus', 'zoomIn', hidden),
        item('Zoom Out', 'CmdOrCtrl+-', 'zoomOut'),
        item('Actual Size', 'CmdOrCtrl+0', 'zoomReset'),
        { type: 'separator' },
        { role: 'togglefullscreen' },
        item('Developer Tools', 'CmdOrCtrl+Alt+I', 'pageDevTools'),
        { label: 'Jape UI Developer Tools', role: 'toggleDevTools', accelerator: 'CmdOrCtrl+Alt+Shift+I' },
      ],
    },
    {
      label: 'History',
      submenu: [
        item('Back', 'CmdOrCtrl+[', 'back'),
        item('Forward', 'CmdOrCtrl+]', 'forward'),
        item('Home', 'CmdOrCtrl+Shift+H', 'home'),
        { type: 'separator' },
        item('Show All History', 'CmdOrCtrl+Y', 'history'),
      ],
    },
    {
      label: 'Bookmarks',
      submenu: [item('Bookmark This Page', 'CmdOrCtrl+D', 'bookmark'), item('Show Bookmarks', 'CmdOrCtrl+Shift+B', 'bookmarks')],
    },
    {
      label: 'Tools',
      submenu: [
        item('Page Notes', 'CmdOrCtrl+E', 'notes'),
        item('Downloads', 'CmdOrCtrl+Shift+J', 'downloads'),
        item('Tidy Tabs', 'CmdOrCtrl+Shift+K', 'tidy'),
        { type: 'separator' },
        item('Screenshot', 'CmdOrCtrl+Alt+S', 'screenshot'),
        item('Full-Page Screenshot', 'CmdOrCtrl+Alt+Shift+S', 'screenshotFull'),
        item('Focus Session…', null, 'focusSession'),
        { type: 'separator' },
        item('Settings…', 'CmdOrCtrl+,', 'settings'),
      ],
    },
    {
      label: 'Tab',
      submenu: [
        item('Next Tab', 'Ctrl+Tab', 'nextTab'),
        item('Previous Tab', 'Ctrl+Shift+Tab', 'prevTab'),
        item('Next Tab', 'CmdOrCtrl+Alt+Right', 'nextTab', hidden),
        item('Previous Tab', 'CmdOrCtrl+Alt+Left', 'prevTab', hidden),
        { type: 'separator' },
        item('Pin / Unpin Tab', null, 'pinTab'),
        item('Duplicate Tab', null, 'duplicateTab'),
        item('Mute / Unmute Tab', null, 'muteTab'),
        ...Array.from({ length: 9 }, (_, i) => item(`Select Tab ${i + 1}`, `CmdOrCtrl+${i + 1}`, `selectTab${i + 1}`, hidden)),
      ],
    },
    {
      // ⌃1…⌃9 and ⌃← ⌃→ on macOS; Alt+Shift elsewhere, where Ctrl+number already selects a tab.
      label: 'Spaces',
      submenu: [
        item('Next Space', isMac ? 'Ctrl+Right' : 'Alt+Shift+Right', 'nextSpace'),
        item('Previous Space', isMac ? 'Ctrl+Left' : 'Alt+Shift+Left', 'prevSpace'),
        { type: 'separator' },
        item('New Space…', null, 'newSpace'),
        item('Edit Current Space…', null, 'editSpace'),
        ...Array.from({ length: 9 }, (_, i) => item(`Switch to Space ${i + 1}`, `${isMac ? 'Ctrl' : 'Alt+Shift'}+${i + 1}`, `selectSpace${i + 1}`, hidden)),
      ],
    },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
