/**
 * Checks a running deployment from the outside: npm run smoke -- --url https://your-app
 * It creates throwaway evaluator users and simulated orders. It does not call the AI model unless --genie yes is given.
 */
import { arg, baseUrl, evalToken, http, mcpClient } from './lib';

let failed = 0;
async function check(name: string, work: () => Promise<unknown>) {
  try {
    const got = await work();
    if (got === false) throw new Error('unexpected result');
    console.log(`PASS  ${name}${typeof got === 'string' ? `  (${got})` : ''}`);
  } catch (err) { failed++; console.log(`FAIL  ${name}  ${(err as Error).message}`); }
}
const expect = (ok: unknown, detail: unknown) => { if (!ok) throw new Error(typeof detail === 'string' ? detail : JSON.stringify(detail)?.slice(0, 300)); };

console.log(`Smoke test of ${baseUrl} at ${new Date().toISOString()}\n`);
await check('web app loads', async () => { const r = await http('/'); const t = await r.text(); expect(r.ok && t.includes('id="root"'), `HTTP ${r.status}`); });
await check('deep link loads', async () => { const r = await http('/restaurants'); expect(r.ok && (await r.text()).includes('id="root"'), `HTTP ${r.status}`); });
await check('health', async () => { const j = await (await http('/api/health')).json() as { status: string; restaurants: number; dishes: number; genie: string }; expect(j.status === 'ok' && j.restaurants === 120 && j.dishes === 3000, j); return `120 restaurants, 3000 dishes, genie ${j.genie}`; });
await check('/mcp refuses a missing token', async () => { const r = await http('/mcp', { body: { jsonrpc: '2.0', id: 1, method: 'tools/list' }, headers: { Accept: 'application/json, text/event-stream' } }); expect(r.status === 401, `HTTP ${r.status}`); });

const profile = { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 };
const [tokenA, tokenB] = await Promise.all([evalToken(profile), evalToken(profile)]);
await check('eval tokens are fresh', async () => tokenA !== tokenB);
const a = await mcpClient(tokenA), b = await mcpClient(tokenB);

await check('MCP lists the eight tools', async () => { const want = ['search_restaurants', 'get_menu', 'add_to_cart', 'view_cart', 'preview_order', 'place_order', 'track_order', 'cancel_order']; const have = a.tools.map((t) => t.name); expect(want.every((w) => have.includes(w)) && have.length === 8, have); });
await check('search_restaurants', async () => { const r = await a.call('search_restaurants', { max_price: 300 }); expect(r.ok && r.data.restaurants.length > 0, r); });
const menu = await a.call('get_menu', { restaurant_id: 'R001' });
interface Dish { id: string; orderable: boolean; price: number }
const dishes: Dish[] = menu.data?.dishes ?? [];
const safe = dishes.find((d) => d.orderable)!, unsafe = dishes.find((d) => !d.orderable)!;
await check('get_menu R001', async () => { expect(menu.ok && dishes.length === 25, menu); });
await check('unsafe dish is refused', async () => { const r = await a.call('add_to_cart', { dish_id: unsafe.id, quantity: 1 }); expect(!r.ok, r); return r.code!; });
await check('closed restaurant is refused', async () => { const c = await mcpClient(await evalToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru' })); const m = await c.call('get_menu', { restaurant_id: 'R013' }); const r = await c.call('add_to_cart', { dish_id: m.data.dishes[0].id, quantity: 1 }); await c.close(); expect(!r.ok && r.code === 'RESTAURANT_CLOSED', r); return r.code!; });
await check('safe dish is added', async () => { const r = await a.call('add_to_cart', { dish_id: safe.id, quantity: 1 }); expect(r.ok && r.data.items.length === 1, r); });
await check('carts are separate', async () => { const r = await b.call('view_cart'); expect(r.ok && r.data.items.length === 0, r); });
await check('place_order without confirmation is refused', async () => { const r = await a.call('place_order', {}); expect(!r.ok, r); return r.code!; });
const old = await a.call('preview_order');
await a.call('add_to_cart', { dish_id: safe.id, quantity: 1 });
await check('cart change cancels the old confirmation', async () => { const r = await a.call('place_order', { confirmation_id: old.data.confirmation_id }); expect(!r.ok, r); return r.code!; });
const fresh = await a.call('preview_order');
await check('another user cannot use the confirmation', async () => { const r = await b.call('place_order', { confirmation_id: fresh.data.confirmation_id }); expect(!r.ok, r); return r.code!; });
const order = await a.call('place_order', { confirmation_id: fresh.data.confirmation_id });
await check('confirmed order is placed', async () => { expect(order.ok && order.data.status === 'PLACED', order); return order.data.order_id; });
await check('confirmation cannot be reused', async () => { const r = await a.call('place_order', { confirmation_id: fresh.data.confirmation_id }); expect(!r.ok, r); return r.code!; });
await check('another user cannot track or cancel it', async () => { const [t, c] = [await b.call('track_order', { order_id: order.data.order_id }), await b.call('cancel_order', { order_id: order.data.order_id })]; expect(!t.ok && !c.ok, [t, c]); });
await check('track_order', async () => { const r = await a.call('track_order', { order_id: order.data.order_id }); expect(r.ok, r); return r.data.status; });
await check('cancel_order', async () => { const r = await a.call('cancel_order', { order_id: order.data.order_id }); expect(r.ok && r.data.status === 'CANCELLED', r); });
await check('orders above 2000 need a second yes', async () => {
  await b.call('add_to_cart', { dish_id: safe.id, quantity: Math.floor(2000 / safe.price) + 1 });
  const p = await b.call('preview_order');
  const first = await b.call('place_order', { confirmation_id: p.data.confirmation_id });
  expect(!first.ok && first.code === 'HIGH_VALUE_CONFIRMATION_REQUIRED', first);
  const second = await b.call('place_order', { confirmation_id: first.data.confirmation_id });
  expect(second.ok, second);
  return `₹${p.data.total}`;
});

/* Accounts, search filters and cart edits, through the web API. Creates one throwaway account. */
const post = (path: string, body: unknown, headers: Record<string, string> = {}) => http(path, { body, headers });
const account = { email: `smoke-${Date.now()}@example.test`, password: `pw-${crypto.randomUUID()}` };
const cookieOf = (r: Response) => r.headers.get('set-cookie')?.split(';')[0] ?? '';
let cookie = '';
await check('/mcp refuses an invalid token', async () => { const r = await http('/mcp', { token: 'not.a.token', body: { jsonrpc: '2.0', id: 1, method: 'tools/list' }, headers: { Accept: 'application/json, text/event-stream' } }); expect(r.status === 401, `HTTP ${r.status}`); });
await check('every tool has typed input and output', async () => expect(a.tools.every((t) => t.inputSchema.type === 'object' && t.outputSchema?.type === 'object'), a.tools));
await check('a badly typed argument is refused', async () => { const r = await a.call('add_to_cart', { dish_id: safe.id, quantity: 'lots' }); expect(!r.ok, r); return r.code!; });
await check('sign up sets a protected cookie', async () => { const r = await post('/api/auth/signup', { ...account, profile: { city: 'Mumbai', diet: 'veg', allergens: ['dairy'] } }); const c = r.headers.get('set-cookie') ?? ''; expect(r.status === 201 && /HttpOnly/i.test(c) && (!baseUrl.startsWith('https') || /Secure/i.test(c)) && /SameSite=Lax/i.test(c), `HTTP ${r.status}`); });
await check('a wrong password is refused', async () => { const r = await post('/api/auth/login', { ...account, password: 'wrong password' }); expect(r.status === 401, `HTTP ${r.status}`); });
await check('log in and read the profile', async () => { const r = await post('/api/auth/login', account); cookie = cookieOf(r); const me = await (await http('/api/auth/me', { headers: { cookie } })).json() as { user: { profile: { city: string } } }; expect(r.ok && me.user.profile.city === 'Mumbai', me); });
await check('another website cannot act for a signed-in user', async () => { const r = await post('/api/commerce/orders/preview', {}, { cookie, origin: 'https://evil.example' }); expect(r.status === 403 && !r.headers.get('access-control-allow-origin'), `HTTP ${r.status}`); });
await check('log out ends the session', async () => { await post('/api/auth/logout', {}, { cookie }); const r = await http('/api/auth/me', { headers: { cookie } }); expect(r.status === 401, `HTTP ${r.status}`); });

interface Hit { cuisine: string; rating: number; is_open: boolean; matching_dishes: { price: number; eta_minutes: number; spice_level: number }[] }
const search = async (q: Record<string, unknown>) => { const r = await a.call('search_restaurants', { limit: 20, ...q }); expect(r.ok && r.data.restaurants.length > 0, r); return r.data.restaurants as Hit[]; };
const ordered = (n: number[]) => n.every((v, i) => i === 0 || n[i - 1]! <= v);
await check('filter by cuisine', async () => expect((await search({ cuisine: 'South Indian' })).every((r) => r.cuisine === 'South Indian'), 'other cuisines returned'));
await check('filter by price', async () => expect((await search({ max_price: 250 })).every((r) => r.matching_dishes.every((d) => d.price <= 250)), 'dearer dishes returned'));
await check('filter by rating', async () => expect((await search({ min_rating: 4.3 })).every((r) => r.rating >= 4.3), 'lower ratings returned'));
await check('filter by delivery time', async () => expect((await search({ max_eta_minutes: 35 })).every((r) => r.matching_dishes.every((d) => d.eta_minutes <= 35)), 'slower dishes returned'));
await check('filter by open restaurants', async () => expect((await search({ open_only: true })).every((r) => r.is_open), 'closed restaurants returned'));
await check('sort by price and by rating', async () => { const p = (await search({ open_only: true, max_price: 9999, sort_by: 'price' })).map((r) => r.matching_dishes[0]!.price); const q = (await search({ open_only: true, sort_by: 'rating' })).map((r) => -r.rating); expect(ordered(p) && ordered(q), { p, q }); });
await check('quantities, totals and removal', async () => {
  const c = await mcpClient(await evalToken(profile));
  await c.call('add_to_cart', { dish_id: safe.id, quantity: 1 });
  const three = await c.call('add_to_cart', { dish_id: safe.id, quantity: 3, mode: 'set' });
  const none = await c.call('add_to_cart', { dish_id: safe.id, quantity: 0, mode: 'set' });
  await c.close();
  expect(three.data.total === 3 * safe.price && none.data.items.length === 0, [three, none]);
});

if (arg('genie') === 'yes') await check('the Genie answers with real tools', async () => {
  const text = await (await http('/api/chat', { token: await evalToken(profile), body: { message: 'order something spicy under 300' } })).text();
  expect(text.includes('"type":"tool_end"') && text.includes('"type":"done"'), text.slice(-400));
});
await Promise.all([a.close(), b.close()]);
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exitCode = failed ? 1 : 0;
