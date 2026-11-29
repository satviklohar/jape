import Anthropic from '@anthropic-ai/sdk';
import type { WebContents } from 'electron';
import type { UiIpc } from '../core/ui-ipc';
import type { KeyValueStore } from '../database/kv';
import { createAiKeyStore } from './ai-key';
import { buildMessages, cleanRequest, systemPrompt, TASK_EFFORT } from './prompts';

export const AI_MODEL = 'claude-opus-5-5';

export interface AiResult {
  text?: string;
  error?: string;
  stopReason?: string | null;
  servedBy?: string;
  truncated?: string[];
}

/**
 * Main-process side of the AI assistant (channels ai:*). Answers stream to the UI as
 * 'ai:event' messages ({ requestId, text }) and the call resolves with the full answer.
 */
export function registerAiIpc(ipc: UiIpc, deps: { kv: KeyValueStore; ui: () => WebContents | null }): void {
  const keys = createAiKeyStore(deps.kv);
  const running = new Map<string, AbortController>();
  const enabled = () => deps.kv.get('ai.enabled', true);

  ipc.handle('ai:status', async () => ({
    enabled: enabled(),
    configured: !!(await keys.get()),
    source: keys.source(),
    model: AI_MODEL,
    encryptionAvailable: await keys.encryptionAvailable(),
  }));
  ipc.handle('ai:saveKey', (key: unknown) => keys.save(key));
  ipc.handle('ai:clearKey', () => keys.clear());
  ipc.handle('ai:setEnabled', (on: unknown) => {
    deps.kv.set('ai.enabled', on === true);
    if (on !== true) for (const c of running.values()) c.abort(); // switching AI off stops everything
  });
  ipc.handle('ai:cancel', (requestId: unknown) => running.get(String(requestId))?.abort());

  ipc.handle('ai:run', async (requestId: unknown, raw: unknown): Promise<AiResult> => {
    const id = String(requestId ?? '').slice(0, 64);
    if (!id || running.has(id)) return { error: 'Invalid request.' };
    if (!enabled()) return { error: 'AI features are turned off.' };
    const apiKey = await keys.get();
    // Checked again: reading the key took a moment, during which the same request could start or AI be switched off.
    if (running.has(id)) return { error: 'Invalid request.' };
    if (!enabled()) return { error: 'AI features are turned off.' };
    if (!apiKey) return { error: 'Add your Anthropic API key first.' };

    let req;
    try {
      req = cleanRequest(raw);
    } catch (err) {
      return { error: (err as Error).message };
    }
    const { messages, truncated } = buildMessages(req);
    const controller = new AbortController();
    running.set(id, controller);
    try {
      const client = new Anthropic({ apiKey });
      const stream = client.beta.messages.stream(
        {
          model: AI_MODEL,
          max_tokens: 64000,
          system: systemPrompt(req.task),
          messages,
          output_config: { effort: TASK_EFFORT[req.task] },
          // If a safety classifier declines, Anthropic re-runs the request on its recommended model.
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
        },
        { signal: controller.signal },
      );
      stream.on('text', (text) => deps.ui()?.send('ai:event', { requestId: id, text }));
      const message = await stream.finalMessage();
      const text = message.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
      if (message.stop_reason === 'refusal') {
        return { error: "Claude declined this request. Try rephrasing it, or attach different pages.", stopReason: 'refusal' };
      }
      return { text, stopReason: message.stop_reason, servedBy: message.model, truncated };
    } catch (err) {
      return { error: describeError(err) };
    } finally {
      running.delete(id);
    }
  });
}

function describeError(err: unknown): string {
  if (err instanceof Anthropic.APIUserAbortError) return 'Stopped.';
  if (err instanceof Anthropic.AuthenticationError) return 'Your API key was rejected. Check it in the AI Assistant settings.';
  if (err instanceof Anthropic.PermissionDeniedError) return "Your API key isn't allowed to use this model.";
  if (err instanceof Anthropic.RateLimitError) return 'Rate limit reached. Wait a moment and try again.';
  if (err instanceof Anthropic.BadRequestError) return `The request was rejected: ${err.message}`;
  if (err instanceof Anthropic.APIConnectionError) return "Couldn't reach Anthropic. Check your internet connection.";
  if (err instanceof Anthropic.InternalServerError) return 'Anthropic had a server problem. Try again in a moment.';
  if (err instanceof Anthropic.APIError) return `AI error ${err.status ?? ''}: ${err.message}`;
  return `AI error: ${(err as Error)?.message ?? String(err)}`;
}
