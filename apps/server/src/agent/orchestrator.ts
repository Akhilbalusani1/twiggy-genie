import { HIGH_VALUE_THRESHOLD, type CartView, type ChatEvent, type OrderView, type PreviewView } from '@twiggy/shared';
import { listOrders } from '../commerce/orders';
import { db, type ConversationDoc, type HistoryEntry, type UserDoc } from '../db/mongo';
import { connectToolbox, type ToolResult, type Toolbox } from '../mcp/client';
import { logger } from '../utils/logger';
import { isExplicitYes } from './confirm';
import { SYSTEM_PROMPT, turnContext } from './prompt';
import { getProvider, type ToolCall, type ToolOutput, type Usage } from './providers';

const MAX_STEPS = 12;
const KEEP_TURNS = 8;
const MAX_HISTORY_RESULT = 5000;

const LABELS: Record<string, string> = {
  search_restaurants: 'Searching restaurants', get_menu: 'Checking the menu', add_to_cart: 'Updating your cart', view_cart: 'Looking at your cart',
  preview_order: 'Preparing your order preview', place_order: 'Placing your order', track_order: 'Checking your order', cancel_order: 'Cancelling your order',
};

/** One line for the visible tool trace, built from the real result. */
export function summarize(name: string, r: ToolResult): string {
  if (!r.ok) return r.error!.message;
  const d = r.data as never;
  switch (name) {
    case 'search_restaurants': {
      const s = d as { total_restaurants: number; city: string; hidden_for_your_safety: { dishes: number }[] };
      const hidden = s.hidden_for_your_safety.reduce((n, h) => n + h.dishes, 0);
      return `${s.total_restaurants} restaurant${s.total_restaurants === 1 ? '' : 's'} in ${s.city}${hidden ? `, unsafe dishes left out` : ''}`;
    }
    case 'get_menu': { const m = d as { restaurant: { name: string }; dishes: { orderable: boolean }[] }; return `${m.restaurant.name}: ${m.dishes.filter((x) => x.orderable).length} of ${m.dishes.length} dishes fit your profile`; }
    case 'add_to_cart': case 'view_cart': { const c = d as CartView; const n = c.items.reduce((s, i) => s + i.quantity, 0); return n ? `${n} item${n === 1 ? '' : 's'}, total ₹${c.total}` : 'Cart is empty'; }
    case 'preview_order': { const p = d as PreviewView; return `Total ₹${p.total}, about ${p.eta_minutes} min`; }
    case 'place_order': case 'track_order': case 'cancel_order': { const o = d as OrderView; return `${o.order_id}: ${o.status.replaceAll('_', ' ').toLowerCase()}`; }
    default: return 'Done';
  }
}

export async function loadConversation(userId: string): Promise<ConversationDoc> {
  const c = await db();
  return (await c.conversations.findOne({ _id: userId })) ?? { _id: userId, history: [], turn: 0, updated_at: new Date(), pending: null };
}

/** Keeps whole turns only, so a tool result is never separated from the call it answers. */
function recentTurns(history: HistoryEntry[]): HistoryEntry[] {
  const starts = history.flatMap((h, i) => (h.role === 'user' ? [i] : []));
  return starts.length > KEEP_TURNS ? history.slice(starts[starts.length - KEEP_TURNS]) : history;
}

type GateState = Pick<ConversationDoc, 'pending' | 'turn'>;
/**
 * The web app's own gate in front of place_order. The backend already checks that the confirmation is valid;
 * this checks that the person actually said yes, in this message, to a preview they saw in an earlier one.
 */
export function placementRefusal(state: GateState, userMessage: string): string | null {
  if (!state.pending) return 'No matching preview is waiting for a yes. Call preview_order, show it, and wait for the user to answer.';
  if (state.pending.turn >= state.turn) return 'The user has not replied to this preview yet. Show it, ask for a yes, and end your turn.';
  if (!isExplicitYes(userMessage, state.pending.total)) return 'The user\'s latest message is not an explicit yes to the preview. Ask them to confirm, or handle the change they asked for.';
  return null;
}

function missingFromPreview({ total, renewed }: NonNullable<GateState['pending']>, reply: string): string | null {
  const said = reply.replaceAll(',', '');
  const amount = `₹${total.toLocaleString('en-IN')}`;
  if (total > HIGH_VALUE_THRESHOLD && !/\b2000\b/.test(said)) {
    return renewed
      ? `The order is not placed yet. The total is ${amount}, which is above ₹2,000. Please check it and confirm this amount once more.`
      : `The total is ${amount}, which is above ₹2,000. Please check the order. If you say yes, I will ask you to confirm the amount once more before placing it.`;
  }
  return said.includes(String(total)) ? null : `The total is ${amount}. Shall I place this order?`;
}

/**
 * What the model sees of a tool result in later turns. Search and menu results are long, and cutting them off would lose
 * the ids behind "the third one", so they are reduced to the fields needed to refer back to a dish.
 */
function forHistory(name: string, content: string): string {
  type D = { id: string; name: string; price: number; orderable: boolean };
  const short = (ds: D[]) => ds.filter((d) => d.orderable).map(({ id, name: dish, price }) => ({ id, name: dish, price }));
  const r = JSON.parse(content) as Record<string, unknown> & { restaurants?: { id: string; name: string; matching_dishes: D[] }[]; restaurant?: { id: string; name: string }; dishes?: D[] };
  if (name === 'search_restaurants' && r.restaurants) return JSON.stringify({ ...r, restaurants: r.restaurants.map((x) => ({ id: x.id, name: x.name, dishes: short(x.matching_dishes) })) });
  if (name === 'get_menu' && r.restaurant && r.dishes) return JSON.stringify({ restaurant: { id: r.restaurant.id, name: r.restaurant.name }, dishes: short(r.dishes) });
  return content.slice(0, MAX_HISTORY_RESULT);
}

export interface TurnStats { tool_calls: { name: string; ok: boolean }[]; usage: Usage; model: string; steps: number }

export async function runTurn(user: UserDoc, message: string, emit: (e: ChatEvent) => void, signal: AbortSignal): Promise<TurnStats> {
  const provider = getProvider();
  const c = await db();
  const [conversation, toolbox, orders] = await Promise.all([loadConversation(user._id), connectToolbox(user._id), listOrders(user._id)]);
  const state: GateState = { pending: conversation.pending, turn: conversation.turn + 1 };
  const added: HistoryEntry[] = [{ role: 'user', text: message, at: new Date() }];
  const stats: TurnStats = { tool_calls: [], usage: { input_tokens: 0, output_tokens: 0, cache_read_tokens: 0 }, model: provider.model, steps: 0 };

  try {
    const cart = (await toolbox.call('view_cart', {})).data as unknown as CartView;
    const context = turnContext(user.profile, cart, Boolean(state.pending), orders[0] ?? null);
    let streamed = '';
    const turn = provider.startTurn({
      system: SYSTEM_PROMPT, tools: toolbox.tools, history: recentTurns(conversation.history), userMessage: `${context}\n\n${message}`, signal,
      onText: (delta) => { streamed += delta; emit({ type: 'text', delta }); },
    });

    let results: ToolOutput[] | undefined;
    let finished = false;
    while (stats.steps < MAX_STEPS) {
      stats.steps++;
      const before = streamed.length;
      const step = await turn.next(results);
      stats.model = provider.model;
      for (const k of ['input_tokens', 'output_tokens', 'cache_read_tokens'] as const) stats.usage[k] += step.usage[k];
      added.push({ role: 'assistant', text: step.text, calls: step.calls, at: new Date() });
      if (!step.calls.length) { finished = true; break; }
      if (streamed.length > before) { streamed += '\n\n'; emit({ type: 'text', delta: '\n\n' }); }

      results = [];
      const record: Extract<HistoryEntry, { role: 'tool' }>['results'] = [];
      // In order, not in parallel: a cart change followed by a preview must happen in that order.
      for (const call of step.calls) {
        const out = await execute(toolbox, call, state, message, emit);
        stats.tool_calls.push({ name: call.name, ok: out.ok });
        results.push({ id: call.id, content: out.content, is_error: !out.ok });
        record.push({ id: call.id, name: call.name, content: forHistory(call.name, out.content), is_error: !out.ok, summary: out.summary });
      }
      added.push({ role: 'tool', results: record, at: new Date() });
    }
    if (!finished) {
      const text = 'That took more steps than I expected, so I stopped. Your cart shows exactly where things are. What would you like next?';
      emit({ type: 'text', delta: text });
      added.push({ role: 'assistant', text, calls: [], at: new Date() });
    }
    // A yes must follow a stated amount, and the ₹2,000 rule must be explained. If the model left either out, say it here.
    const missing = finished && state.pending?.turn === state.turn ? missingFromPreview(state.pending, streamed) : null;
    if (missing) {
      const text = `\n\n${missing}`;
      emit({ type: 'text', delta: text });
      const last = added.at(-1);
      if (last?.role === 'assistant') last.text += text;
    }
    await c.conversations.updateOne(
      { _id: user._id },
      { $set: { turn: state.turn, pending: state.pending, updated_at: new Date(), history: recentTurns([...conversation.history, ...added]) } }, { upsert: true },
    );
    logger.info({ user: user._id, steps: stats.steps, tools: stats.tool_calls.length, usage: stats.usage }, 'turn done');
    return stats;
  } finally {
    await toolbox.close().catch((err) => logger.warn({ err }, 'toolbox close failed'));
  }
}

async function execute(toolbox: Toolbox, call: ToolCall, state: GateState, userMessage: string, emit: (e: ChatEvent) => void): Promise<{ ok: boolean; content: string; summary: string }> {
  emit({ type: 'tool_start', id: call.id, tool: call.name, label: LABELS[call.name] ?? 'Working' });
  const refusal = call.name === 'place_order' ? placementRefusal(state, userMessage) : null;
  let result: ToolResult;
  if (refusal) result = { ok: false, data: {}, error: { code: 'CONFIRMATION_INVALID', message: refusal } };
  else {
    try {
      // The yes answers the preview this user last saw, so its id comes from our record. Models can miscopy long random ids.
      const args = call.name === 'place_order' ? { confirmation_id: state.pending!.confirmation_id } : call.args;
      result = await toolbox.call(call.name, args);
    } catch (err) {
      logger.warn({ err, tool: call.name }, 'tool call failed');
      result = { ok: false, data: {}, error: { code: 'INTERNAL', message: 'The tool could not be reached. Try once more, then tell the user.' } };
    }
  }

  if (result.ok) {
    if (call.name === 'add_to_cart') { state.pending = null; emit({ type: 'cart', cart: result.data as unknown as CartView }); }
    if (call.name === 'view_cart') emit({ type: 'cart', cart: result.data as unknown as CartView });
    if (call.name === 'preview_order') {
      const preview = result.data as unknown as PreviewView;
      state.pending = { confirmation_id: preview.confirmation_id, total: preview.total, turn: state.turn };
      emit({ type: 'preview', preview });
    }
    if (call.name === 'place_order') { state.pending = null; emit({ type: 'order', order: result.data as unknown as OrderView }); }
    if (call.name === 'track_order' || call.name === 'cancel_order') emit({ type: 'order', order: result.data as unknown as OrderView });
  } else if (result.error!.code === 'HIGH_VALUE_CONFIRMATION_REQUIRED') {
    // Same cart, new confirmation id: the person has to answer again in their next message.
    const total = Number(result.error!.total ?? HIGH_VALUE_THRESHOLD);
    state.pending = { confirmation_id: String(result.error!.confirmation_id), total, turn: state.turn, renewed: true };
    emit({ type: 'renewed', confirmation_id: state.pending.confirmation_id, expires_at: String(result.error!.expires_at) });
  }

  const summary = refusal ? 'Waiting for your yes first' : summarize(call.name, result);
  emit({ type: 'tool_end', id: call.id, tool: call.name, ok: result.ok, summary });
  return { ok: result.ok, content: JSON.stringify(result.ok ? result.data : { error: result.error }), summary };
}
