// Permission requests waiting for the user's answer. Each one is pushed to Jape's UI
// (`sec:permissionRequest`), answered with `sec:permissionAnswer`, and otherwise refused after a
// timeout, when its page navigates or closes, or when too many pile up. Whatever ends a request,
// the UI hears `sec:permissionResolved` so the prompt goes away.

import { randomUUID } from 'node:crypto';
import type { Decision, PermissionRequestPayload } from './permissions-kinds';

export const PROMPT_TIMEOUT_MS = 60_000;
const MAX_PER_PAGE = 4;
const MAX_TOTAL = 30;

export type PromptEnd = 'answered' | 'timeout' | 'cancelled' | 'overflow' | 'no-ui';
export interface PromptResult {
  decision: Decision;
  remember: boolean;
  end: PromptEnd;
}

export type PromptRequest = Omit<PermissionRequestPayload, 'id' | 'expiresAt'>;

interface Pending {
  payload: PermissionRequestPayload;
  key: string;
  waiters: ((r: PromptResult) => void)[];
  timer: ReturnType<typeof setTimeout>;
}

export interface PromptQueue {
  request(req: PromptRequest): Promise<PromptResult>;
  /** Returns false when there is no such request (already answered, timed out, or made up). */
  answer(id: unknown, decision: unknown, remember: unknown): boolean;
  /** Refuses every request from one page (it navigated away or closed). */
  cancelFor(wcId: number): void;
  pending(): PermissionRequestPayload[];
}

export function createPromptQueue(opts: {
  /** Sends to Jape's UI; returns false if the UI isn't there to show a prompt. */
  send: (channel: string, payload: unknown) => boolean;
  timeoutMs?: number;
  now?: () => number;
}): PromptQueue {
  const timeoutMs = opts.timeoutMs ?? PROMPT_TIMEOUT_MS;
  const now = opts.now ?? Date.now;
  const byId = new Map<string, Pending>();

  function finish(p: Pending, result: PromptResult) {
    if (!byId.delete(p.payload.id)) return;
    clearTimeout(p.timer);
    for (const w of p.waiters) w(result);
    opts.send('sec:permissionResolved', { id: p.payload.id, decision: result.decision, end: result.end });
  }
  const refuse = (end: PromptEnd): PromptResult => ({ decision: 'block', remember: false, end });

  return {
    request(req) {
      // The same page asking the same thing again joins the request already showing.
      const key = `${req.wcId}\n${req.partition}\n${req.origin}\n${req.embeddedOrigin ?? ''}\n${[...req.kinds].sort().join(',')}`;
      for (const p of byId.values())
        if (p.key === key) return new Promise<PromptResult>((resolve) => p.waiters.push(resolve));

      const forPage = [...byId.values()].filter((p) => p.payload.wcId === req.wcId).length;
      if (forPage >= MAX_PER_PAGE || byId.size >= MAX_TOTAL) return Promise.resolve(refuse('overflow'));

      const payload: PermissionRequestPayload = { ...req, kinds: [...req.kinds], id: randomUUID(), expiresAt: now() + timeoutMs };
      return new Promise<PromptResult>((resolve) => {
        const p: Pending = { payload, key, waiters: [resolve], timer: setTimeout(() => finish(p, refuse('timeout')), timeoutMs) };
        byId.set(payload.id, p);
        if (!opts.send('sec:permissionRequest', payload)) finish(p, refuse('no-ui'));
      });
    },
    answer(id, decision, remember) {
      if (typeof id !== 'string' || (decision !== 'allow' && decision !== 'block')) return false;
      const p = byId.get(id);
      if (!p) return false;
      finish(p, { decision, remember: remember === true, end: 'answered' });
      return true;
    },
    cancelFor(wcId) {
      for (const p of [...byId.values()]) if (p.payload.wcId === wcId) finish(p, refuse('cancelled'));
    },
    pending: () => [...byId.values()].map((p) => ({ ...p.payload, kinds: [...p.payload.kinds] })),
  };
}
