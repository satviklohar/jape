import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent, type WebContents } from 'electron';

/**
 * IPC registration that only answers Jape's own UI window. Feature modules (developer/, business/,
 * ai/) register their channels through this so they get the same sender check.
 * Arguments arrive from the renderer: validate them in the handler.
 */
export function createUiIpc(ui: () => WebContents | null) {
  const fromUi = (e: IpcMainEvent | IpcMainInvokeEvent) => e.sender === ui();
  return {
    handle(channel: string, fn: (...args: any[]) => unknown): void {
      ipcMain.handle(channel, (e, ...args) => (fromUi(e) ? fn(...args) : undefined));
    },
    listen(channel: string, fn: (...args: any[]) => void): void {
      ipcMain.on(channel, (e, ...args) => {
        if (fromUi(e)) fn(...args);
      });
    },
  };
}
export type UiIpc = ReturnType<typeof createUiIpc>;
