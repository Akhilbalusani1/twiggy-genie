import Anthropic from '@anthropic-ai/sdk';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import OpenAI from 'openai';
import { env } from '../config/env';
import type { HistoryEntry } from '../db/mongo';
import { AppError } from '../utils/errors';

export interface ToolCall { id: string; name: string; args: Record<string, unknown> }
export interface ToolOutput { id: string; content: string; is_error: boolean }
export interface Usage { input_tokens: number; output_tokens: number; cache_read_tokens: number }
export interface Step { text: string; calls: ToolCall[]; usage: Usage }
export interface TurnInput { system: string; tools: Tool[]; history: HistoryEntry[]; userMessage: string; signal: AbortSignal; onText(delta: string): void }
/** One user turn. Call next() with no results first, then with the results of the calls it returned. */
export interface Turn { next(results?: ToolOutput[]): Promise<Step> }
export interface Provider { name: string; model: string; startTurn(input: TurnInput): Turn }

const MAX_TOKENS = 8000;

function anthropicProvider(): Provider {
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, timeout: 90_000 });
  const model = env.ANTHROPIC_MODEL;
  return {
    name: 'anthropic', model,
    startTurn({ system, tools, history, userMessage, signal, onText }) {
      const messages: Anthropic.Beta.BetaMessageParam[] = [];
      for (const h of history) {
        if (h.role === 'user') messages.push({ role: 'user', content: h.text });
        else if (h.role === 'assistant') {
          const content: Anthropic.Beta.BetaContentBlockParam[] = [
            ...(h.text ? [{ type: 'text' as const, text: h.text }] : []),
            ...h.calls.map((c) => ({ type: 'tool_use' as const, id: c.id, name: c.name, input: c.args })),
          ];
          if (content.length) messages.push({ role: 'assistant', content });
        } else messages.push({ role: 'user', content: h.results.map((r) => ({ type: 'tool_result' as const, tool_use_id: r.id, content: r.content, is_error: r.is_error })) });
      }
      messages.push({ role: 'user', content: userMessage });
      return {
        async next(results) {
          if (results) messages.push({ role: 'user', content: results.map((r) => ({ type: 'tool_result', tool_use_id: r.id, content: r.content, is_error: r.is_error })) });
          const stream = client.beta.messages.stream({
            model, max_tokens: MAX_TOKENS, cache_control: { type: 'ephemeral' },
            system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
            tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema as Anthropic.Beta.BetaTool.InputSchema })),
            messages, output_config: { effort: env.ANTHROPIC_EFFORT },
            betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
          }, { signal });
          stream.on('text', onText);
          const msg = await stream.finalMessage();
          messages.push({ role: 'assistant', content: msg.content as Anthropic.Beta.BetaContentBlockParam[] });
          const usage = { input_tokens: msg.usage.input_tokens + (msg.usage.cache_creation_input_tokens ?? 0), output_tokens: msg.usage.output_tokens, cache_read_tokens: msg.usage.cache_read_input_tokens ?? 0 };
          let text = msg.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
          if (msg.stop_reason === 'refusal' && !text) onText(text = 'Sorry, I can\'t help with that. I can help you find and order food.');
          const calls = msg.stop_reason === 'tool_use'
            ? msg.content.flatMap((b) => (b.type === 'tool_use' ? [{ id: b.id, name: b.name, args: (b.input ?? {}) as Record<string, unknown> }] : [])) : [];
          return { text, calls, usage };
        },
      };
    },
  };
}

/** Some OpenAI-compatible servers reject JSON Schema keywords they do not know. The MCP server still validates everything. */
function simpleSchema(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(simpleSchema);
  if (!node || typeof node !== 'object') return node;
  const drop = new Set(['$schema', 'additionalProperties', 'exclusiveMinimum', 'exclusiveMaximum', 'default']);
  return Object.fromEntries(Object.entries(node).filter(([k]) => !drop.has(k)).map(([k, v]) => [k, simpleSchema(v)]));
}

const pause = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  signal.addEventListener('abort', () => { clearTimeout(t); reject(signal.reason as Error); }, { once: true });
});

/**
 * Gemini signs its tool calls and wants the signature back. Calls replayed from an earlier turn, or made by another
 * fallback model, have no usable one, so this marks them as unsigned. Returns false when there was nothing left to mark.
 */
function fillSignatures(messages: OpenAI.ChatCompletionMessageParam[]): boolean {
  const unsigned = 'skip_thought_signature_validator';
  let changed = false;
  for (const m of messages) {
    if (m.role !== 'assistant') continue;
    for (const call of (m.tool_calls ?? []) as { extra_content?: { google?: { thought_signature?: string } } }[]) {
      if (call.extra_content?.google?.thought_signature === unsigned) continue;
      call.extra_content = { google: { thought_signature: unsigned } };
      changed = true;
    }
  }
  return changed;
}

/** A reply normally starts within 3 seconds. A request that has not started by now is stuck, so the next model gets a turn. */
const START_TIMEOUT_MS = 15_000;

/** Models that recently hit a quota or got stuck are skipped until this time. */
const restingUntil = new Map<string, number>();

export function openaiCompatible(name: string, apiKey: string, baseURL: string | undefined, models: string[], startTimeoutMs = START_TIMEOUT_MS): Provider {
  const client = new OpenAI({ apiKey, baseURL, timeout: startTimeoutMs, maxRetries: 0 });
  type Params = Omit<OpenAI.ChatCompletionCreateParamsStreaming, 'model'>;
  let lastModel = models[0]!;
  /** Tries each model, then waits briefly for the per-minute quota to refill, before giving up. */
  async function open(params: Params, signal: AbortSignal) {
    let last: unknown;
    // Later rounds also allow more time to start, in case every model is slow rather than one being stuck.
    for (const [round, wait] of [0, 4000, 10_000, 20_000].entries()) {
      if (wait) await pause(wait, signal);
      const now = Date.now();
      const ready = models.filter((m) => (restingUntil.get(m) ?? 0) <= now);
      for (const model of ready.length ? ready : models) {
        try {
          const stream = await client.chat.completions.create({ ...params, model }, { signal, timeout: startTimeoutMs * (round + 1) });
          lastModel = model;
          return stream;
        } catch (err) {
          last = err;
          const status = err instanceof OpenAI.APIError ? err.status : undefined;
          if (status === 400 && /thought.?signature/i.test(String(err)) && fillSignatures(params.messages)) return open(params, signal);
          if (signal.aborted || (status !== undefined && status !== 404 && status !== 429 && status < 500)) throw err;
          if (status === 429) restingUntil.set(model, Date.now() + (/per ?day/i.test(String(err)) ? 3_600_000 : 20_000));
          if (err instanceof OpenAI.APIConnectionTimeoutError) restingUntil.set(model, Date.now() + 60_000);
          if (status === 404) restingUntil.set(model, Date.now() + 3_600_000);
        }
      }
    }
    throw last;
  }
  return {
    name,
    /** The model that answered most recently. */
    get model() { return lastModel; },
    startTurn({ system, tools, history, userMessage, signal, onText }) {
      const messages: OpenAI.ChatCompletionMessageParam[] = [{ role: 'system', content: system }];
      for (const h of history) {
        if (h.role === 'user') messages.push({ role: 'user', content: h.text });
        else if (h.role === 'assistant') {
          if (h.text || h.calls.length) {
            messages.push({ role: 'assistant', content: h.text || null, ...(h.calls.length && { tool_calls: h.calls.map((c) => ({ id: c.id, type: 'function' as const, function: { name: c.name, arguments: JSON.stringify(c.args) } })) }) });
          }
        } else for (const r of h.results) messages.push({ role: 'tool', tool_call_id: r.id, content: r.content });
      }
      messages.push({ role: 'user', content: userMessage });
      return {
        async next(results) {
          for (const r of results ?? []) messages.push({ role: 'tool', tool_call_id: r.id, content: r.content });
          const stream = await open({
            messages, stream: true, stream_options: { include_usage: true },
            tools: tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: simpleSchema(t.inputSchema) as Record<string, unknown> } })),
          }, signal);
          let text = '';
          const usage: Usage = { input_tokens: 0, output_tokens: 0, cache_read_tokens: 0 };
          const calls: OpenAI.ChatCompletionMessageFunctionToolCall[] = [];
          for await (const chunk of stream) {
            if (chunk.usage) {
              const cached = chunk.usage.prompt_tokens_details?.cached_tokens ?? 0;
              Object.assign(usage, { input_tokens: chunk.usage.prompt_tokens - cached, output_tokens: chunk.usage.completion_tokens, cache_read_tokens: cached });
            }
            const delta = chunk.choices[0]?.delta;
            if (delta?.content) { text += delta.content; onText(delta.content); }
            for (const d of delta?.tool_calls ?? []) {
              // Spread keeps vendor extras (Gemini needs its thought signature sent back unchanged).
              const { index, function: fn, ...rest } = d;
              const at = index ?? calls.length;
              const call = (calls[at] ??= { ...rest, id: d.id ?? `call_${at}_${Date.now()}`, type: 'function', function: { name: '', arguments: '' } } as OpenAI.ChatCompletionMessageFunctionToolCall);
              if (fn?.name) call.function.name = fn.name;
              if (fn?.arguments) call.function.arguments += fn.arguments;
            }
          }
          const complete = calls.filter(Boolean);
          messages.push({ role: 'assistant', content: text || null, ...(complete.length && { tool_calls: complete }) });
          return { text, usage, calls: complete.map((c) => ({ id: c.id, name: c.function.name, args: parseArgs(c.function.arguments) })) };
        },
      };
    },
  };
}

function parseArgs(json: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(json || '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch { return {}; } // The tool's own schema then rejects the call and the model can correct itself.
}

const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai/';
const list = (s: string) => s.split(',').map((m) => m.trim()).filter(Boolean);

function createProvider(): Provider | null {
  switch (env.llmProvider) {
    case 'anthropic': return env.ANTHROPIC_API_KEY ? anthropicProvider() : null;
    case 'openai': return env.OPENAI_API_KEY && env.OPENAI_MODEL ? openaiCompatible('openai', env.OPENAI_API_KEY, env.OPENAI_BASE_URL, list(env.OPENAI_MODEL)) : null;
    case 'gemini': return env.GEMINI_API_KEY ? openaiCompatible('gemini', env.GEMINI_API_KEY, GEMINI_BASE_URL, list(env.GEMINI_MODELS)) : null;
  }
}
export const llmConfigured = () => ({ gemini: env.GEMINI_API_KEY, anthropic: env.ANTHROPIC_API_KEY, openai: env.OPENAI_API_KEY && env.OPENAI_MODEL }[env.llmProvider] ? true : false);

let provider: Provider | null = null;
export function getProvider(): Provider {
  if (provider) return provider;
  provider = createProvider();
  if (!provider) throw new AppError('LLM_NOT_CONFIGURED', 'The Genie\'s AI model is not set up on this server yet. You can still browse and order from the Restaurants page.', 503);
  return provider;
}
/** Tests only: replaces the model with a scripted one. */
export function setProviderForTests(p: Provider | null) { provider = p; }
