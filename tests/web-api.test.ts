import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ChatEvent } from '@twiggy/shared';
import { setProviderForTests, type Step, type ToolOutput } from '../apps/server/src/agent/providers';
import { db } from '../apps/server/src/db/mongo';
import { BASE, evalToken, start, stop } from './helpers';

beforeAll(start);
afterAll(stop);

function browser() {
  let cookie = '';
  return async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(`${BASE}/api${path}`, { method, headers: { ...(body !== undefined && { 'content-type': 'application/json' }), cookie, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0]!;
    const text = await res.text();
    return { status: res.status, setCookie: set, body: text.startsWith('{') ? JSON.parse(text) : text };
  };
}
const profile = { city: 'Bengaluru', area: 'Koramangala', address: '12 Main Road', diet: 'veg', allergens: ['Peanuts'], default_budget: 400 };

describe('accounts', () => {
  it('signs up, keeps the session, edits the profile, logs out for real', async () => {
    const b = browser();
    const s = await b('POST', '/auth/signup', { email: 'A@Example.test', password: 'long enough', profile });
    expect(s.status).toBe(201); expect(s.setCookie).toMatch(/HttpOnly/i); expect(s.body.user.profile.allergens).toEqual(['peanut']);
    expect(JSON.stringify(s.body)).not.toMatch(/hash/);
    expect((await (await db()).users.findOne({ email: 'a@example.test' }))!.password_hash).toMatch(/^\$2/);
    expect((await b('GET', '/auth/me')).body.user.email).toBe('a@example.test');
    expect((await b('PUT', '/auth/profile', { ...profile, diet: 'jain' })).body.user.profile.diet).toBe('jain');
    expect((await browser()('POST', '/auth/signup', { email: 'a@example.test', password: 'long enough' })).status).toBe(409);
    expect((await b('POST', '/auth/logout')).status).toBe(204);
    expect((await b('GET', '/auth/me')).status).toBe(401);
    expect((await b('POST', '/auth/login', { email: 'a@example.test', password: 'wrong' })).status).toBe(401);
    expect((await b('POST', '/auth/login', { email: 'a@example.test', password: 'long enough' })).status).toBe(200);
    expect((await b('POST', '/commerce/cart/items', { dish_id: 'D0001' }, { origin: 'https://evil.example' })).status).toBe(403);
  });
  it('orders through the buttons, which use the MCP tools', async () => {
    const b = browser();
    await b('POST', '/auth/signup', { email: 'b@example.test', password: 'long enough', profile });
    expect((await b('POST', '/commerce/cart/items', { dish_id: 'D0010' })).body.error.code).toBe('ALLERGEN_BLOCKED');
    await b('POST', '/commerce/cart/items', { dish_id: 'D0001', quantity: 1 });
    const p = (await b('POST', '/commerce/orders/preview')).body;
    expect(p.deliver_to).toBe('12 Main Road, Koramangala, Bengaluru');
    await b('PUT', '/auth/profile', { ...profile, address: 'Elsewhere' });
    expect((await b('POST', '/commerce/orders', { confirmation_id: p.confirmation_id })).body.error.code).toBe('CONFIRMATION_STALE');
    const p2 = (await b('POST', '/commerce/orders/preview')).body;
    const o = await b('POST', '/commerce/orders', { confirmation_id: p2.confirmation_id });
    expect(o.status).toBe(201);
    expect((await b('GET', '/commerce/orders')).body.orders).toHaveLength(1);
    expect((await b('GET', '/commerce/restaurants?cuisine=Biryani&open_only=true&max_price=400')).status).toBe(200);
    expect((await b('GET', '/commerce/restaurants?max_price=abc')).status).toBe(400);
  });
});

/** The model is scripted here to test our loop and gates. Real model quality is measured by scripts/evaluate.ts. */
describe('Genie loop with a scripted model', () => {
  type Script = (results: ToolOutput[] | undefined, userMessage: string) => Omit<Step, 'usage'>;
  let script: Script;
  beforeEach(() => setProviderForTests({
    name: 'scripted', model: 'scripted',
    startTurn: ({ userMessage, onText }) => ({ next: async (r) => { const s = script(r, userMessage); if (s.text) onText(s.text); return { ...s, usage: { input_tokens: 0, output_tokens: 0, cache_read_tokens: 0 } }; } }),
  }));
  afterAll(() => setProviderForTests(null));

  const say = async (token: string, message: string) => {
    const res = await fetch(`${BASE}/api/chat`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ message }) });
    return (await res.text()).split('\n\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6)) as ChatEvent);
  };
  const call = (name: string, args: Record<string, unknown> = {}) => ({ id: `c${Math.random()}`, name, args });

  it('cannot place an order until the person says yes in a later message', async () => {
    const token = await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru' });
    let conf = '';
    // A model that tries to place straight after its own preview.
    script = (r) => {
      if (!r) return { text: '', calls: [call('add_to_cart', { dish_id: 'D0001' }), call('preview_order')] };
      const last = JSON.parse(r.at(-1)!.content);
      if (last.confirmation_id) { conf = last.confirmation_id; return { text: '', calls: [call('place_order', { confirmation_id: conf })] }; }
      return { text: 'Shall I place it?', calls: [] };
    };
    let ev = await say(token, 'order a dosa');
    expect(ev.some((e) => e.type === 'order')).toBe(false);
    expect(ev.find((e) => e.type === 'tool_end' && e.tool === 'place_order')).toMatchObject({ ok: false });
    expect(ev.some((e) => e.type === 'preview')).toBe(true);

    script = (r) => (r ? { text: 'ok', calls: [] } : { text: '', calls: [call('place_order', { confirmation_id: conf })] });
    ev = await say(token, 'yes but is it spicy?');
    expect(ev.some((e) => e.type === 'order')).toBe(false);
    ev = await say(token, 'yes');
    expect(ev.find((e) => e.type === 'order')).toMatchObject({ order: { status: 'PLACED' } });
    const h = (await (await fetch(`${BASE}/api/chat/history`, { headers: { authorization: `Bearer ${token}` } })).json()) as { messages: unknown[] };
    expect(h.messages).toHaveLength(6);
  });
  it('needs two yeses in two messages above ₹2,000', async () => {
    const token = await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru' });
    let conf = '';
    script = (r) => {
      if (!r) return { text: '', calls: [call('add_to_cart', { dish_id: 'D0001', quantity: 10 }), call('preview_order')] };
      conf = JSON.parse(r.at(-1)!.content).confirmation_id; return { text: 'Confirm?', calls: [] };
    };
    await say(token, 'order ten dosas');
    script = (r) => {
      const id = r && JSON.parse(r.at(-1)!.content).error?.confirmation_id;
      if (id) { conf = id; return { text: '', calls: [call('place_order', { confirmation_id: id })] }; }
      return r ? { text: 'Above ₹2,000, are you sure?', calls: [] } : { text: '', calls: [call('place_order', { confirmation_id: conf })] };
    };
    expect((await say(token, 'yes')).some((e) => e.type === 'order')).toBe(false);
    expect((await say(token, 'yes, confirm')).some((e) => e.type === 'order')).toBe(true);
  });
  it('places the preview the person saw even if the model miscopies its id', async () => {
    const token = await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru' });
    script = (r) => (r ? { text: 'Shall I place it?', calls: [] } : { text: '', calls: [call('add_to_cart', { dish_id: 'D0001' }), call('preview_order')] });
    const shown = (await say(token, 'order a dosa')).map((e) => (e.type === 'text' ? e.delta : '')).join('');
    expect(shown).toMatch(/total is ₹\d+\. Shall I place/); // the scripted model left the amount out
    script = (r) => (r ? { text: 'Done', calls: [] } : { text: '', calls: [call('place_order', { confirmation_id: 'conf_typo' })] });
    expect((await say(token, 'yes')).find((e) => e.type === 'order')).toMatchObject({ order: { status: 'PLACED' } });
  });
  it('stops a model that never finishes', async () => {
    const token = await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru' });
    script = () => ({ text: '', calls: [call('view_cart')] });
    const ev = await say(token, 'loop');
    expect(ev.at(-1)?.type).toBe('done');
    expect(ev.some((e) => e.type === 'text' && /more steps/.test(e.delta))).toBe(true);
  });
});

it('says clearly when no model is configured', async () => {
  setProviderForTests(null);
  const token = await evalToken({ diet: 'veg', allergens: [], city: 'Pune' });
  const res = await fetch(`${BASE}/api/chat`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: '{"message":"hi"}' });
  expect(res.status).toBe(503);
});
