// Typed calls to the main-process Focus handlers (src/focus/focus-ipc.ts).
import { invoke } from '../../bridge';
import type { FocusState } from '../../../focus/focus-logic';

/** Electron wraps handler errors as "Error invoking remote method 'focus:x': Error: <message>". */
export function errorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? 'Something went wrong.');
  return raw.replace(/^Error invoking remote method '[^']+':\s*/, '').replace(/^Error:\s*/, '');
}

async function call<T>(channel: string, ...args: unknown[]): Promise<T> {
  try {
    return await invoke<T>(channel, ...args);
  } catch (err) {
    throw new Error(errorMessage(err));
  }
}

export const focusApi = {
  state: () => call<FocusState>('focus:state'),
  setBlocklist: (list: string[]) => call<string[]>('focus:setBlocklist', list),
  start: (minutes: number, list: string[]) => call<FocusState>('focus:start', minutes, list),
  extend: () => call<FocusState>('focus:extend'),
  end: () => call<{ state: FocusState; minutes: number }>('focus:end'),
};
