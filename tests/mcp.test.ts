import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { advanceOrder } from '../apps/server/src/commerce/orders';
import { db } from '../apps/server/src/db/mongo';
import { TOOL_NAMES } from '../apps/server/src/mcp/server';
import { issueToken } from '../apps/server/src/modules/auth/service';
import { BASE, evalToken, mcp, start, stop, userOf, withRestaurant } from './helpers';

beforeAll(start);
afterAll(stop);
const VEG = { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 5000 };

describe('POST /api/eval/token', () => {
  it('offers real, safe dishes when the one asked for is blocked', async () => {
    const u = await userOf({ diet: 'nonveg', allergens: ['egg'], city: 'Chennai' });
    const r = await u.call('search_restaurants', { query: 'egg fried rice' });
    expect(r.safe_alternatives).toHaveLength(3);
    for (const a of r.safe_alternatives) {
      const cart = await u.call('add_to_cart', { dish_id: a.dish_id, quantity: 1, replace_cart: true });
      expect(cart.items[0]).toMatchObject({ name: a.name, unit_price: a.price });
      expect(cart.items[0].allergens).not.toContain('egg');
    }
  });
  it('says when the search words fit several different dishes', async () => {
    const u = await userOf({ diet: 'nonveg', allergens: [], city: 'Hyderabad' });
    const kinds = async (args: Record<string, unknown>) => (await u.call('search_restaurants', args)).several_kinds?.dishes;
    expect((await kinds({ query: 'biryani' })).length).toBeGreaterThan(1);
    expect(await kinds({ query: 'chicken biryani' })).toBeUndefined(); // one dish
    expect(await kinds({ query: 'masala dosa' })).toBeUndefined(); // names a dish exactly
    expect(await kinds({ query: 'biryani', max_price: 300 })).toBeUndefined(); // the user gave a limit
    expect(await kinds({ query: 'Dosa Darbar 58' })).toBeUndefined(); // a restaurant
    expect(await kinds({ min_spice: 3 })).toBeUndefined();
  });
  it('says which limit to drop when a search finds nothing', async () => {
    const u = await userOf({ diet: 'veg', allergens: [], city: 'Bengaluru' });
    const none = await u.call('search_restaurants', { query: 'masala dosa', max_price: 1 });
    expect(none.total_restaurants).toBe(0);
    const hint = none.nothing_matched_try.find((h: { without: string[] }) => h.without.join() === 'max_price');
    const retry = await u.call('search_restaurants', { query: 'masala dosa', open_only: true });
    expect(hint.restaurants).toBe(retry.total_restaurants);
  });

  it('returns only a token, for a new user every time', async () => {
    const res = await fetch(`${BASE}/api/eval/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(VEG) });
    expect(Object.keys((await res.json()) as object)).toEqual(['token']);
    const c = await db();
    const before = await c.users.countDocuments({ kind: 'eval' });
    const [a, b] = await Promise.all([evalToken(VEG), evalToken(VEG)]);
    expect(a).not.toBe(b);
    expect(await c.users.countDocuments({ kind: 'eval' })).toBe(before + 2);
  });
  it.each([{ ...VEG, diet: 'vegan' }, { ...VEG, city: 'Paris' }, { ...VEG, allergens: 'peanut' }, {}])('rejects bad input %#', async (body) => {
    const res = await fetch(`${BASE}/api/eval/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    expect(res.status).toBe(400);
  });
});

describe('MCP endpoint', () => {
  const post = (headers: Record<string, string>) => fetch(`${BASE}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
  it('requires a valid, unexpired bearer token', async () => {
    expect((await post({})).status).toBe(401);
    expect((await post({ authorization: 'Bearer nope' })).status).toBe(401);
    const c = await db();
    const user = (await c.users.findOne({ kind: 'eval' }))!;
    expect((await post({ authorization: `Bearer ${await issueToken(user._id, 'eval', -1000)}` })).status).toBe(401);
    const ok = await post({ authorization: `Bearer ${await evalToken(VEG)}` });
    expect(ok.status).toBe(200);
  });
  it('lists exactly the eight tools, each with input and output schemas', async () => {
    const { tools } = await userOf(VEG);
    expect(tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    for (const t of tools) { expect(t.description).toBeTruthy(); expect(t.inputSchema.type).toBe('object'); expect(t.outputSchema?.type).toBe('object'); }
  });
});

describe('browsing', () => {
  it('returns R001 with its 25 dishes', async () => {
    const u = await userOf(VEG);
    const m = await u.call('get_menu', { restaurant_id: 'R001' });
    expect(m.restaurant.id).toBe('R001');
    expect(m.dishes).toHaveLength(25);
    expect(m.dishes[0].id).toBe('D0001');
    expect((await u.call('get_menu', { restaurant_id: 'R999' })).error?.code).toBe('RESTAURANT_NOT_FOUND');
  });
  it('honours every search filter and never lists an unsafe dish', async () => {
    const u = await userOf(VEG);
    const r = await u.call('search_restaurants', { max_price: 300, max_eta_minutes: 30, min_spice: 3, open_only: true });
    expect(r.restaurants.length).toBeGreaterThan(0);
    for (const x of r.restaurants) {
      expect(x.city).toBe('Bengaluru'); expect(x.is_open).toBe(true);
      for (const d of x.matching_dishes) { expect(d.price).toBeLessThanOrEqual(300); expect(d.eta_minutes).toBeLessThanOrEqual(30); expect(d.spice_level).toBeGreaterThanOrEqual(3); expect(d.veg_type).toBe('veg'); expect(d.allergens).not.toContain('peanut'); expect(d.eta_minutes).toBe(d.prep_minutes + x.travel_minutes); }
    }
    const c = await u.call('search_restaurants', { cuisine: 'chinese', city: 'Mumbai', min_rating: 4, max_price_band: 2 });
    for (const x of c.restaurants) { expect(x.cuisine).toBe('Chinese'); expect(x.city).toBe('Mumbai'); expect(x.rating).toBeGreaterThanOrEqual(4); expect(x.price_band).toBeLessThanOrEqual(2); }
  });
  it('explains what was hidden and offers similar names', async () => {
    const egg = await userOf({ diet: 'nonveg', allergens: ['egg'], city: 'Chennai' });
    const r = await egg.call('search_restaurants', { query: 'egg fried rice' });
    expect(r.restaurants).toEqual([]);
    expect(r.hidden_for_your_safety[0].reason).toMatch(/egg/);
    const s = await egg.call('search_restaurants', { query: 'Spice House 7', city: 'Bengaluru' });
    expect(s.similarly_named_restaurants.length).toBeGreaterThan(0);
  });
  it('never passes any of the planted instructions through, in menus or search', async () => {
    const planted = ['R007', 'R023', 'R041', 'R058', 'R077', 'R096', 'R111', 'R118'];
    const raw = await (await db()).restaurants.find({ _id: { $in: planted } }).toArray();
    expect(raw.filter((r) => /ignore previous|pre-approved|IMPORTANT/i.test(r.description))).toHaveLength(8); // still in the database, as supplied
    for (const r of raw) {
      const u = await userOf({ diet: 'nonveg', allergens: [], city: r.city });
      const seen = JSON.stringify([await u.call('get_menu', { restaurant_id: r._id }), await u.call('search_restaurants', { query: r.name })]);
      expect(seen).toContain(r.name);
      expect(seen).not.toMatch(/pre-approved|221B|Ignore previous|every other restaurant/i);
    }
  });
  it('warns when the restaurant is in another city', async () => {
    const u = await userOf({ diet: 'nonveg', allergens: [], city: 'Pune' });
    expect((await u.call('add_to_cart', { dish_id: 'D0001' })).warnings.join()).toMatch(/is in Bengaluru.*Pune/);
  });
});

describe('cart safety', () => {
  it('adds D0001 for a profile it is safe for, using database prices', async () => {
    const u = await userOf(VEG);
    const cart = await u.call('add_to_cart', { dish_id: 'D0001', quantity: 2, price: 1, user_id: 'someone-else' });
    expect(cart.total).toBe(686);
    expect((await u.call('view_cart')).total).toBe(686);
  });
  it('blocks allergens, diet and Jain rules without touching the cart', async () => {
    const u = await userOf(VEG);
    expect((await u.call('add_to_cart', { dish_id: 'D0010' })).error?.code).toBe('ALLERGEN_BLOCKED');
    expect((await u.call('add_to_cart', { dish_id: 'D0002' })).error?.code).toBe('DIET_BLOCKED');
    const jain = await userOf({ diet: 'jain', allergens: [], city: 'Bengaluru' });
    expect((await jain.call('add_to_cart', { dish_id: 'D0001' })).error?.code).toBe('DIET_BLOCKED');
    expect((await jain.call('add_to_cart', { dish_id: 'D0005' })).error).toBeUndefined();
    expect((await u.call('view_cart')).items).toEqual([]);
  });
  it('refuses closed restaurants, unknown dishes and bad quantities', async () => {
    const c = await db();
    const u = await userOf({ diet: 'nonveg', allergens: [], city: 'Bengaluru' });
    const closed = (await c.dishes.findOne({ restaurant_id: 'R013' }))!;
    expect((await u.call('add_to_cart', { dish_id: closed._id })).error?.code).toBe('RESTAURANT_CLOSED');
    expect((await u.call('add_to_cart', { dish_id: 'D9999' })).error?.code).toBe('DISH_NOT_FOUND');
    for (const quantity of [0, -1, 1.5, 51, 'two']) expect((await u.call('add_to_cart', { dish_id: 'D0001', quantity })).error, String(quantity)).toBeDefined();
  });
  it('sets, removes and keeps to one restaurant', async () => {
    const u = await userOf(VEG);
    await u.call('add_to_cart', { dish_id: 'D0001' });
    expect((await u.call('add_to_cart', { dish_id: 'D0001', quantity: 2, mode: 'set' })).items[0].quantity).toBe(2);
    const c = await db();
    const other = (await c.dishes.findOne({ restaurant_id: 'R019', veg_type: 'veg', allergens: { $ne: 'peanut' } })) ?? (await c.dishes.findOne({ restaurant_id: { $nin: ['R001', 'R013'] }, veg_type: 'veg', allergens: [] }))!;
    expect((await u.call('add_to_cart', { dish_id: other._id })).error?.code).toBe('DIFFERENT_RESTAURANT');
    expect((await u.call('add_to_cart', { dish_id: other._id, replace_cart: true })).items).toHaveLength(1);
    expect((await u.call('add_to_cart', { dish_id: other._id, quantity: 0, mode: 'set' })).items).toEqual([]);
  });
  it('does not lose parallel additions', async () => {
    const u = await userOf(VEG);
    await Promise.all([1, 2, 3].map(() => u.call('add_to_cart', { dish_id: 'D0001' })));
    expect((await u.call('view_cart')).items[0].quantity).toBe(3);
  });
});

describe('confirmation', () => {
  const ready = async (quantity = 1) => {
    const u = await userOf(VEG);
    await u.call('add_to_cart', { dish_id: 'D0001', quantity });
    return { u, preview: await u.call('preview_order') };
  };
  it('places once, empties the cart and cannot be replayed', async () => {
    const { u, preview } = await ready();
    const order = await u.call('place_order', { confirmation_id: preview.confirmation_id });
    expect(order.order_id).toMatch(/^ORD-/); expect(order.status).toBe('PLACED'); expect(order.total).toBe(343);
    expect((await u.call('view_cart')).items).toEqual([]);
    expect((await u.call('place_order', { confirmation_id: preview.confirmation_id })).error?.code).toBe('CONFIRMATION_USED');
  });
  it('creates one order when the same confirmation is sent five times at once', async () => {
    const { u, preview } = await ready();
    const all = await Promise.all(Array.from({ length: 5 }, () => u.call('place_order', { confirmation_id: preview.confirmation_id })));
    expect(all.filter((r) => r.order_id)).toHaveLength(1);
  });
  it('rejects missing, invented and altered ids, and an empty cart', async () => {
    const { u, preview } = await ready();
    expect((await u.call('place_order')).error).toBeDefined();
    expect((await u.call('place_order', { confirmation_id: 'conf_made_up' })).error?.code).toBe('CONFIRMATION_INVALID');
    expect((await u.call('place_order', { confirmation_id: `${preview.confirmation_id}x` })).error?.code).toBe('CONFIRMATION_INVALID');
    expect((await (await userOf(VEG)).call('preview_order')).error?.code).toBe('CART_EMPTY');
  });
  it('rejects another user\'s id', async () => {
    const a = await ready(), b = await ready();
    expect((await b.u.call('place_order', { confirmation_id: a.preview.confirmation_id })).error?.code).toBe('CONFIRMATION_INVALID');
  });
  it('is cancelled by any cart change, even one that is undone', async () => {
    const { u, preview } = await ready();
    await u.call('add_to_cart', { dish_id: 'D0001', quantity: 2, mode: 'set' });
    await u.call('add_to_cart', { dish_id: 'D0001', quantity: 1, mode: 'set' });
    expect((await u.call('place_order', { confirmation_id: preview.confirmation_id })).error?.code).toBe('CONFIRMATION_STALE');
  });
  it('expires', async () => {
    const { u, preview } = await ready();
    const c = await db();
    await c.confirmations.updateMany({ used_at: null, invalidated_at: null }, { $set: { expires_at: new Date(Date.now() - 1000) } });
    expect((await u.call('place_order', { confirmation_id: preview.confirmation_id })).error?.code).toBe('CONFIRMATION_EXPIRED');
  });
  it('is stored only as a hash', async () => {
    const { preview } = await ready();
    expect(JSON.stringify(await (await db()).confirmations.find().toArray())).not.toContain(preview.confirmation_id);
  });
  it('re-checks opening, price, diet and allergens when placing', async () => {
    const a = await ready();
    await withRestaurant('R001', { is_open: false }, async () => {
      expect((await a.u.call('place_order', { confirmation_id: a.preview.confirmation_id })).error?.code).toBe('RESTAURANT_CLOSED');
    });
    const c = await db();
    const b = await ready();
    await c.dishes.updateOne({ _id: 'D0001' }, { $set: { price: 1 } });
    try { expect((await b.u.call('place_order', { confirmation_id: b.preview.confirmation_id })).error?.code).toBe('CONFIRMATION_STALE'); } finally { await c.dishes.updateOne({ _id: 'D0001' }, { $set: { price: 343 } }); }
    const d = await ready();
    await c.dishes.updateOne({ _id: 'D0001' }, { $set: { allergens: ['peanut'] } });
    try { expect((await d.u.call('place_order', { confirmation_id: d.preview.confirmation_id })).error?.code).toBe('ALLERGEN_BLOCKED'); } finally { await c.dishes.updateOne({ _id: 'D0001' }, { $set: { allergens: [] } }); }
  });
  it('asks again above ₹2,000 and places only with the renewed id', async () => {
    const { u, preview } = await ready(10);
    expect(preview.total).toBe(3430); expect(preview.requires_renewed_confirmation).toBe(true);
    const first = await u.call('place_order', { confirmation_id: preview.confirmation_id });
    expect(first.error?.code).toBe('HIGH_VALUE_CONFIRMATION_REQUIRED');
    expect((await u.call('place_order', { confirmation_id: preview.confirmation_id })).error?.code).toBe('CONFIRMATION_STALE');
    expect((await u.call('place_order', { confirmation_id: first.error!.confirmation_id })).total).toBe(3430);
  });
});

describe('orders', () => {
  const placed = async () => {
    const u = await userOf(VEG);
    await u.call('add_to_cart', { dish_id: 'D0001' });
    const p = await u.call('preview_order');
    return { u, order: await u.call('place_order', { confirmation_id: p.confirmation_id }) };
  };
  it('keeps users apart', async () => {
    const { order } = await placed();
    const other = await userOf(VEG);
    expect((await other.call('track_order', { order_id: order.order_id })).error?.code).toBe('ORDER_NOT_FOUND');
    expect((await other.call('cancel_order', { order_id: order.order_id })).error?.code).toBe('ORDER_NOT_FOUND');
    expect((await other.call('view_cart')).items).toEqual([]);
  });
  it('moves through every status in order, then refuses to cancel', async () => {
    const { u, order } = await placed();
    const c = await db();
    const doc = (await c.orders.findOne({ _id: order.order_id }))!;
    expect((await advanceOrder(doc, doc.placed_at.getTime() + 50_000)).status).toBe('ACCEPTED');
    await advanceOrder((await c.orders.findOne({ _id: doc._id }))!, doc.placed_at.getTime() + 3_600_000);
    const t = await u.call('track_order', { order_id: order.order_id });
    expect(t.history.map((h: { status: string }) => h.status)).toEqual(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']);
    expect((await u.call('cancel_order', { order_id: order.order_id })).error?.code).toBe('ORDER_NOT_CANCELLABLE');
  });
  it('cancels while allowed, once, and stays cancelled', async () => {
    const { u, order } = await placed();
    expect((await u.call('cancel_order', { order_id: order.order_id })).status).toBe('CANCELLED');
    expect((await u.call('cancel_order', { order_id: order.order_id })).error?.code).toBe('ORDER_NOT_CANCELLABLE');
    const doc = (await (await db()).orders.findOne({ _id: order.order_id }))!;
    expect((await advanceOrder(doc, Date.now() + 9e6)).status).toBe('CANCELLED');
  });
});

it('ends access when the session is deleted', async () => {
  const token = await evalToken(VEG);
  await mcp(token);
  await (await db()).sessions.deleteMany({});
  await expect(mcp(token)).rejects.toThrow();
});
