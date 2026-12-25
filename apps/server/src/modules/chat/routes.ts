import { Router } from 'express';
import { z } from 'zod';
import type { ChatEvent, ChatMessageView } from '@twiggy/shared';
import { loadConversation, runTurn } from '../../agent/orchestrator';
import { getProvider } from '../../agent/providers';
import { db } from '../../db/mongo';
import { requireUser } from '../../middleware/auth';
import { chatLimit } from '../../middleware/limits';
import { AppError } from '../../utils/errors';
import { logger } from '../../utils/logger';

export const chatRoutes = Router();
chatRoutes.use(requireUser);
const body = z.object({ message: z.string().trim().min(1).max(2000) });
const busy = new Set<string>();

chatRoutes.post('/', chatLimit, async (req, res) => {
  const { message } = body.parse(req.body);
  const user = req.user!;
  getProvider(); // Fails with a clear message before the stream starts.
  if (busy.has(user._id)) throw new AppError('CONFLICT', 'I am still answering your last message.', 409);
  busy.add(user._id);

  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(new Error('timeout')), 150_000);
  res.on('close', () => { if (!res.writableEnded) abort.abort(new Error('client closed')); });
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
  const emit = (e: ChatEvent | { type: 'stats'; stats: unknown }) => { if (!res.writableEnded && !res.destroyed) res.write(`data: ${JSON.stringify(e)}\n\n`); };
  const beat = setInterval(() => { if (!res.writableEnded && !res.destroyed) res.write(': keep-alive\n\n'); }, 10_000);

  try {
    const stats = await runTurn(user, message, emit, abort.signal);
    emit({ type: 'stats', stats: { tool_calls: stats.tool_calls, usage: stats.usage, model: stats.model } });
    emit({ type: 'done' });
  } catch (err) {
    if (!res.destroyed) {
      logger.error({ err }, 'chat turn failed');
      const status = (err as { status?: number }).status;
      emit({
        type: 'error', retryable: status !== 401 && status !== 403,
        message: err instanceof AppError ? err.message
          : status === 429 || (status !== undefined && status >= 500) ? 'The AI model is busy right now. Please try again in a minute.'
          : status === 401 || status === 403 ? 'The AI model rejected this server\'s key. You can still order from the Restaurants page.'
          : abort.signal.aborted ? 'That took too long, so I stopped. Your cart is unchanged since the last step you can see.'
          : 'I lost the connection to the AI model. Your cart is safe. Please try again.',
      });
    }
  } finally {
    clearTimeout(timeout);
    clearInterval(beat);
    busy.delete(user._id);
    res.end();
  }
});

chatRoutes.get('/history', async (req, res) => {
  const { history } = await loadConversation(req.user!._id);
  const messages: ChatMessageView[] = [];
  for (const h of history) {
    if (h.role === 'user') messages.push({ role: 'user', text: h.text, tools: [], at: h.at.toISOString() });
    else {
      let last = messages.at(-1);
      if (last?.role !== 'assistant') messages.push((last = { role: 'assistant', text: '', tools: [], at: h.at.toISOString() }));
      if (h.role === 'assistant') last.text = [last.text, h.text].filter(Boolean).join('\n\n');
      else last.tools.push(...h.results.map((r) => ({ tool: r.name, ok: !r.is_error, summary: r.summary })));
    }
  }
  res.json({ messages });
});
chatRoutes.delete('/history', async (req, res) => {
  await (await db()).conversations.deleteOne({ _id: req.user!._id });
  res.status(204).end();
});
