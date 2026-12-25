import { Router } from 'express';
import type { CartView, OrderView, PreviewView } from '@twiggy/shared';
import { getMenu, listCuisines, searchRestaurants } from '../../commerce/catalogue';
import { listOrders } from '../../commerce/orders';
import { callToolOnce } from '../../mcp/client';
import { addInput, placeInput, searchInput } from '../../mcp/schemas';
import { requireUser } from '../../middleware/auth';

export const commerceRoutes = Router();
commerceRoutes.use(requireUser);

const NUMBERS = new Set(['max_price', 'max_price_band', 'min_rating', 'max_eta_minutes', 'min_spice', 'max_spice', 'limit']);
/** Query strings are text, so convert numbers and booleans before the shared schema validates them. */
function fromQuery(q: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(q).filter(([, v]) => v !== '').map(([k, v]) => [k, NUMBERS.has(k) ? Number(v) : v === 'true' ? true : v === 'false' ? false : v]));
}

commerceRoutes.get('/cuisines', async (_req, res) => { res.json({ cuisines: await listCuisines() }); });
commerceRoutes.get('/restaurants', async (req, res) => { res.json(await searchRestaurants(req.user!.profile, searchInput.parse(fromQuery(req.query)), 3)); });
commerceRoutes.get('/restaurants/:id/menu', async (req, res) => { res.json(await getMenu(req.user!.profile, req.params.id)); });

// Everything about carts and orders goes through the MCP tools, the same path the Genie and outside clients use.
commerceRoutes.get('/cart', async (req, res) => { res.json(await callToolOnce<CartView>(req.user!._id, 'view_cart')); });
commerceRoutes.post('/cart/items', async (req, res) => { res.json(await callToolOnce<CartView>(req.user!._id, 'add_to_cart', addInput.parse(req.body))); });
commerceRoutes.post('/orders/preview', async (req, res) => { res.json(await callToolOnce<PreviewView>(req.user!._id, 'preview_order')); });
commerceRoutes.post('/orders', async (req, res) => { res.status(201).json(await callToolOnce<OrderView>(req.user!._id, 'place_order', placeInput.parse(req.body))); });
commerceRoutes.get('/orders', async (req, res) => { res.json({ orders: await listOrders(req.user!._id) }); });
commerceRoutes.get('/orders/:id', async (req, res) => { res.json(await callToolOnce<OrderView>(req.user!._id, 'track_order', { order_id: req.params.id })); });
commerceRoutes.post('/orders/:id/cancel', async (req, res) => { res.json(await callToolOnce<OrderView>(req.user!._id, 'cancel_order', { order_id: req.params.id })); });
