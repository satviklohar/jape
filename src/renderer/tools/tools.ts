import { useEffect } from 'react';

// Floating browser tools (Peek, Reader view, Screenshot, Focus sessions, Web panels) live in the
// overlay layer. Anything — the toolbar's Tools menu, the app menu, the command bar — opens one with
// window.japeTools.open(name, args); each tool listens for its own name with useToolEvents().

export type ToolName = 'peek' | 'reader' | 'screenshot' | 'focus' | 'panels' | 'siteinfo' | 'performance' | 'qr';
export interface ToolEvent {
  name: ToolName;
  args?: Record<string, unknown>;
}

const EVENT = 'jape-tool';

export function openTool(name: ToolName, args?: Record<string, unknown>): void {
  window.dispatchEvent(new CustomEvent<ToolEvent>(EVENT, { detail: { name, args } }));
}

/** Calls `handler(args)` whenever something asks to open tool `name`. */
export function useToolEvents(name: ToolName, handler: (args: Record<string, unknown>) => void): void {
  useEffect(() => {
    const listener = (e: Event) => {
      const detail = (e as CustomEvent<ToolEvent>).detail;
      if (detail?.name === name) handler(detail.args ?? {});
    };
    window.addEventListener(EVENT, listener);
    return () => window.removeEventListener(EVENT, listener);
  }, [name, handler]);
}

declare global {
  interface Window {
    japeTools?: { open: typeof openTool };
  }
}
window.japeTools = { open: openTool };
