import { createHash, randomBytes } from 'node:crypto';
import type { ClientSession } from 'mongodb';
import { HIGH_VALUE_THRESHOLD, ORDER_STATUSES, type OrderStatus, type OrderView, type PreviewView } from '@twiggy/shared';
import { env } from '../config/env';
import { db, mongoClient, type ConfirmationDoc, type OrderDoc, type UserDoc } from '../db/mongo';
import { AppError } from '../utils/errors';
import { invalidateConfirmations, resolveCart, type ResolvedCart } from './carts';
import { deliverTo } from './eta';

const CONFIRMATION_TTL_MS = 10 * 60_000;
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`;

/** Fingerprint of exactly what the user was shown: dishes, quantities, prices, total and destination. */
function cartHash(r: ResolvedCart, destination: string): string {
  const lines = r.view.items.map((i) => `${i.dish_id}x${i.quantity}@${i.unit_price}`).sort();
  return sha256([...lines, r.view.total, destination].join('|'));
}

function assertPlaceable(r: ResolvedCart) {
  if (!r.view.items.length && !r.blocks.length) throw new AppError('CART_EMPTY', 'The cart is empty.', 409);
  if (r.blocks[0]) throw r.blocks[0];
}

async function issueConfirmation(user: UserDoc, r: ResolvedCart, renewed: boolean) {
  const c = await db();
  await invalidateConfirmations(user._id);
  const id = `conf_${randomBytes(24).toString('base64url')}`;
  const expires_at = new Date(Date.now() + CONFIRMATION_TTL_MS);
  await c.confirmations.insertOne({
    _id: sha256(id), user_id: user._id, cart_version: r.cart.version, cart_hash: cartHash(r, deliverTo(user.profile)), total: r.view.total,
    renewed, created_at: new Date(), expires_at, used_at: null, invalidated_at: null,
  });
  return { confirmation_id: id, expires_at: expires_at.toISOString() };
}

export async function previewOrder(user: UserDoc): Promise<PreviewView> {
  const r = await resolveCart(user._id, user.profile);
  assertPlaceable(r);
  const high = r.view.total > HIGH_VALUE_THRESHOLD;
  const budget = user.profile.default_budget;
  const warnings = [...r.view.warnings];
  if (budget && r.view.total > budget) warnings.push(`The total ${rupees(r.view.total)} is above your usual budget of ${rupees(budget)}.`);
  return {
    ...r.view, warnings, ...(await issueConfirmation(user, r, false)), deliver_to: deliverTo(user.profile),
    requires_renewed_confirmation: high,
    message: high
      ? `Nothing is ordered yet. Show this preview and wait for an explicit yes. Because the total is above ${rupees(HIGH_VALUE_THRESHOLD)}, the user will be asked to confirm a second time.`
      : 'Nothing is ordered yet. Show this preview to the user and only place the order after they explicitly say yes.',
  };
}

async function checkConfirmation(user: UserDoc, conf: ConfirmationDoc | null, session?: ClientSession): Promise<ResolvedCart> {
  // A confirmation that belongs to someone else is reported exactly like one that does not exist.
  if (!conf || conf.user_id !== user._id) throw new AppError('CONFIRMATION_INVALID', 'This confirmation_id is not valid. Call preview_order to get one.', 403);
  if (conf.used_at) throw new AppError('CONFIRMATION_USED', 'This confirmation_id was already used. Call preview_order for a new order.', 409);
  if (conf.invalidated_at) throw new AppError('CONFIRMATION_STALE', 'The cart, address or preview changed after this confirmation was issued. Preview the order again.', 409);
  if (conf.expires_at.getTime() <= Date.now()) throw new AppError('CONFIRMATION_EXPIRED', 'This confirmation has expired. Preview the order again.', 409);
  const r = await resolveCart(user._id, user.profile, session);
  assertPlaceable(r);
  if (r.cart.version !== conf.cart_version || r.view.total !== conf.total || cartHash(r, deliverTo(user.profile)) !== conf.cart_hash) {
    throw new AppError('CONFIRMATION_STALE', 'The cart or its prices changed after the preview. Preview the order again.', 409);
  }
  return r;
}

export async function placeOrder(user: UserDoc, confirmationId: string): Promise<OrderView> {
  const c = await db();
  const hash = sha256(confirmationId);
  const conf = await c.confirmations.findOne({ _id: hash });
  const checked = await checkConfirmation(user, conf);

  if (checked.view.total > HIGH_VALUE_THRESHOLD && !conf!.renewed) {
    const next = await issueConfirmation(user, checked, true);
    throw new AppError(
      'HIGH_VALUE_CONFIRMATION_REQUIRED',
      `Not ordered. The total is ${rupees(checked.view.total)}, above ${rupees(HIGH_VALUE_THRESHOLD)}. Ask the user to confirm this amount again. Only after a new explicit yes, call place_order with the new confirmation_id.`,
      409, { total: checked.view.total, threshold: HIGH_VALUE_THRESHOLD, ...next },
    );
  }

  // Consume the confirmation, create the order and empty the cart together, or not at all.
  const session = mongoClient().startSession();
  try {
    const order = await session.withTransaction(async () => {
      const now = new Date();
      const claimed = await c.confirmations.findOneAndUpdate(
        { _id: hash, user_id: user._id, used_at: null, invalidated_at: null, expires_at: { $gt: now } },
        { $set: { used_at: now } }, { session, returnDocument: 'before' },
      );
      if (!claimed) throw new AppError('CONFIRMATION_USED', 'This confirmation_id was already used or replaced.', 409);
      const r = await checkConfirmation(user, claimed, session);
      const emptied = await c.carts.updateOne({ _id: user._id, version: claimed.cart_version }, { $set: { items: [], updated_at: now }, $inc: { version: 1 } }, { session });
      if (emptied.modifiedCount !== 1) throw new AppError('CONFIRMATION_STALE', 'The cart changed after the preview. Preview the order again.', 409);
      const doc: OrderDoc = {
        _id: `ORD-${randomBytes(5).toString('hex').toUpperCase()}`, user_id: user._id, confirmation_hash: hash,
        restaurant: { id: r.restaurant!._id, name: r.restaurant!.name }, items: r.view.items,
        subtotal: r.view.subtotal, delivery_fee: r.view.delivery_fee, total: r.view.total, deliver_to: deliverTo(user.profile), eta_minutes: r.view.eta_minutes!,
        status: 'PLACED', history: [{ status: 'PLACED', at: now }], placed_at: now,
      };
      await c.orders.insertOne(doc, { session });
      return doc;
    });
    return orderView(order);
  } finally {
    await session.endSession();
  }
}

/* ---------- status simulator ---------- */

/** Seconds after placement at which each simulated status begins. */
export const SCHEDULE: [OrderStatus, number][] = [['PLACED', 0], ['ACCEPTED', 45], ['PREPARING', 180], ['OUT_FOR_DELIVERY', 360], ['DELIVERED', 600]];
const CANCELLABLE: OrderStatus[] = ['PLACED', 'ACCEPTED'];

/** Moves an order forward one valid step at a time until it matches the clock. Every step is stored with its own time. */
export async function advanceOrder(order: OrderDoc, now = Date.now()): Promise<OrderDoc> {
  const c = await db();
  let current = order;
  while (current.status !== 'CANCELLED' && current.status !== 'DELIVERED') {
    const next = SCHEDULE[ORDER_STATUSES.indexOf(current.status) + 1]!;
    const at = new Date(current.placed_at.getTime() + (next[1] * 1000) / env.SIMULATOR_SPEED);
    if (at.getTime() > now) break;
    const updated = await c.orders.findOneAndUpdate(
      { _id: current._id, status: current.status }, { $set: { status: next[0] }, $push: { history: { status: next[0], at } } }, { returnDocument: 'after' },
    );
    current = updated ?? (await c.orders.findOne({ _id: current._id }))!;
  }
  return current;
}

/** Background pass for hosts that keep running. Reads advance orders too, so serverless hosts stay correct. */
export async function simulatorTick() {
  const c = await db();
  const active = await c.orders.find({ status: { $nin: ['DELIVERED', 'CANCELLED'] } }).limit(200).toArray();
  for (const o of active) await advanceOrder(o);
}

export function orderView(o: OrderDoc): OrderView {
  return {
    order_id: o._id, status: o.status, restaurant: o.restaurant, items: o.items, subtotal: o.subtotal, delivery_fee: o.delivery_fee, total: o.total, currency: 'INR',
    deliver_to: o.deliver_to, eta_minutes: o.eta_minutes, placed_at: o.placed_at.toISOString(), can_cancel: CANCELLABLE.includes(o.status), simulated: true,
    history: o.history.map((h) => ({ status: h.status, at: h.at.toISOString() })),
  };
}

async function ownedOrder(userId: string, orderId: string): Promise<OrderDoc> {
  const c = await db();
  const order = await c.orders.findOne({ _id: orderId.trim().toUpperCase(), user_id: userId });
  if (!order) throw new AppError('ORDER_NOT_FOUND', 'You have no order with that id.', 404);
  return advanceOrder(order);
}

export async function trackOrder(userId: string, orderId: string): Promise<OrderView> {
  return orderView(await ownedOrder(userId, orderId));
}

export async function cancelOrder(userId: string, orderId: string): Promise<OrderView> {
  const c = await db();
  const order = await ownedOrder(userId, orderId);
  const updated = await c.orders.findOneAndUpdate(
    { _id: order._id, user_id: userId, status: { $in: CANCELLABLE } },
    { $set: { status: 'CANCELLED' }, $push: { history: { status: 'CANCELLED', at: new Date() } } }, { returnDocument: 'after' },
  );
  if (!updated) throw new AppError('ORDER_NOT_CANCELLABLE', `This order is ${order.status} and can no longer be cancelled. Orders can be cancelled until the kitchen starts preparing them.`, 409, { status: order.status });
  return orderView(updated);
}

export async function listOrders(userId: string): Promise<OrderView[]> {
  const c = await db();
  const orders = await c.orders.find({ user_id: userId }).sort({ placed_at: -1 }).limit(50).toArray();
  return Promise.all(orders.map(async (o) => orderView(await advanceOrder(o))));
}
