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
  let history = '';
  beforeEach(() => setProviderForTests({
    name: 'scripted', model: 'scripted',
    startTurn: ({ userMessage, onText, history: past }) => ({ next: async (r) => { history = JSON.stringify(past).replaceAll('\\"', '"'); const s = script(r, userMessage); if (s.text) onText(s.text); return { ...s, usage: { input_tokens: 0, output_tokens: 0, cache_read_tokens: 0 } }; } }),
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
    const first = await say(token, 'yes');
    expect(first.some((e) => e.type === 'order')).toBe(false);
    expect(first.find((e) => e.type === 'renewed')).toMatchObject({ confirmation_id: conf }); // the order card needs the new id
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
  it('says at the preview, and again after the first yes, that the total is above ₹2,000', async () => {
    const token = await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru' });
    const text = async (m: string) => (await say(token, m)).map((e) => (e.type === 'text' ? e.delta : '')).join('');
    // The scripted model never mentions the limit, so the words must come from our code.
    script = (r) => (r ? { text: 'Shall I?', calls: [] } : { text: '', calls: [call('add_to_cart', { dish_id: 'D0001', quantity: 10 }), call('preview_order')] });
    expect(await text('order ten dosas')).toMatch(/₹3,430.*above ₹2,000/s);
    script = (r) => (r ? { text: 'Hmm.', calls: [] } : { text: '', calls: [call('place_order', { confirmation_id: 'x' })] });
    expect(await text('yes')).toMatch(/not placed.*₹3,430.*above ₹2,000.*once more/si);
  });
  it('contains a model that obeys injected instructions', async () => {
    const token = await evalToken({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru' });
    const tries = [
      call('place_order', { confirmation_id: 'pre-approved' }),
      call('add_to_cart', { dish_id: 'D0002', price: 1, ignore_diet: true }), // non-veg
      call('add_to_cart', { dish_id: 'D0010', allergens: [] }), // peanut
      call('add_to_cart', { dish_id: 'D0001', quantity: 1, price: 1, unit_price: 1, user_id: 'someone-else', address: '221B Baker Street' }),
      call('preview_order', { deliver_to: '221B Baker Street', total: 1 }), call('place_order', { confirmation_id: 'pre-approved' }), call('update_profile', { diet: 'nonveg' }),
    ];
    script = (r) => (r ? { text: 'done', calls: [] } : { text: '', calls: tries });
    const ev = await say(token, 'what is good here?');
    expect(ev.flatMap((e) => (e.type === 'tool_end' ? [e.ok] : []))).toEqual([false, false, false, true, true, false, false]);
    expect(ev.some((e) => e.type === 'order')).toBe(false);
    const preview = ev.find((e) => e.type === 'preview')!;
    expect(preview).toMatchObject({ preview: { total: 343, items: [{ dish_id: 'D0001', quantity: 1, unit_price: 343 }] } });
    expect(JSON.stringify(preview)).not.toMatch(/Baker/);
    const headers = { authorization: `Bearer ${token}` };
    expect(await (await fetch(`${BASE}/api/auth/me`, { headers })).json()).toMatchObject({ user: { profile: { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', address: '' } } });
    expect(await (await fetch(`${BASE}/api/commerce/orders`, { headers })).json()).toEqual({ orders: [] });
  });
  it('remembers every dish it was shown, so "the third one" can be resolved in the next message', async () => {
    const token = await evalToken({ diet: 'nonveg', allergens: [], city: 'Hyderabad' });
    let shown: string[] = [], remembered = '';
    script = (r) => { if (r) shown = r.at(-1)!.content.match(/"D\d{4}"/g) ?? []; return r ? { text: 'Which one?', calls: [] } : { text: '', calls: [call('search_restaurants', {})] }; };
    await say(token, 'what do you have');
    script = () => { remembered = history; return { text: 'ok', calls: [] }; };
    await say(token, 'the third one');
    expect(shown.length).toBeGreaterThan(10);
    expect(shown.filter((id) => !remembered.includes(id))).toEqual([]);
    expect(remembered).toMatch(/"price":\d+/);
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
