import type { ClientSession } from 'mongodb';
import { type CartLine, type CartView, type Profile } from '@twiggy/shared';
import { db, type CartDoc, type CartItem, type DishDoc, type RestaurantDoc, type UserDoc } from '../db/mongo';
import { AppError } from '../utils/errors';
import { travel } from './eta';
import { allergenWarnings, checkDish } from './policy';

export const MAX_QUANTITY = 50;
/** Dataset prices are treated as final: delivery is free and no fee is added on top. */
export const DELIVERY_FEE = 0;

export async function readCart(userId: string, session?: ClientSession): Promise<CartDoc> {
  const c = await db();
  return (await c.carts.findOne({ _id: userId }, { session })) ?? { _id: userId, items: [], version: 0, updated_at: new Date(0) };
}

export interface ResolvedCart { cart: CartDoc; view: CartView; restaurant: RestaurantDoc | null; blocks: AppError[] }

/** Prices, ETA and safety are recomputed from the database on every read. Nothing here comes from the caller. */
export async function resolveCart(userId: string, profile: Profile, session?: ClientSession): Promise<ResolvedCart> {
  const c = await db();
  const cart = await readCart(userId, session);
  const dishes = cart.items.length ? await c.dishes.find({ _id: { $in: cart.items.map((i) => i.dish_id) } }, { session }).toArray() : [];
  const byId = new Map(dishes.map((d) => [d._id, d]));
  const blocks: AppError[] = [];
  const items: CartLine[] = [];
  let prep = 0;
  for (const { dish_id, quantity } of cart.items) {
    const d = byId.get(dish_id);
    if (!d) { blocks.push(new AppError('DISH_NOT_FOUND', `${dish_id} is no longer on the menu. Remove it to continue.`, 409)); continue; }
    for (const b of checkDish(d, profile)) blocks.push(new AppError(b.code, `${d.name} ${b.reason}. Remove it to continue.`, 409, { dish_id }));
    prep = Math.max(prep, d.prep_minutes);
    items.push({ dish_id, name: d.name, veg_type: d.veg_type, spice_level: d.spice_level, allergens: d.allergens, quantity, unit_price: d.price, line_total: d.price * quantity });
  }
  const restaurantId = dishes[0]?.restaurant_id;
  const restaurant = restaurantId ? await c.restaurants.findOne({ _id: restaurantId }, { session }) : null;
  if (restaurant && !restaurant.is_open) blocks.push(new AppError('RESTAURANT_CLOSED', `${restaurant.name} is closed and is not taking orders.`, 409));
  const subtotal = items.reduce((s, i) => s + i.line_total, 0);
  return {
    cart, restaurant, blocks,
    view: {
      restaurant: restaurant ? { id: restaurant._id, name: restaurant.name, is_open: restaurant.is_open } : null,
      items, subtotal, delivery_fee: DELIVERY_FEE, total: subtotal + (items.length ? DELIVERY_FEE : 0), currency: 'INR',
      eta_minutes: restaurant ? prep + travel(profile, restaurant).travel_minutes : null,
      warnings: [...blocks.map((b) => b.message), ...(restaurant && restaurant.city !== profile.city ? [`${restaurant.name} is in ${restaurant.city}, but your delivery city is ${profile.city}. Delivery would take very long.`] : []), ...(items.length ? allergenWarnings(profile) : [])],
    },
  };
}

export async function invalidateConfirmations(userId: string) {
  const c = await db();
  await c.confirmations.updateMany({ user_id: userId, used_at: null, invalidated_at: null }, { $set: { invalidated_at: new Date() } });
}

function assertOrderable(dish: DishDoc, restaurant: RestaurantDoc, profile: Profile) {
  const [block] = checkDish(dish, profile);
  if (block) throw new AppError(block.code, `${dish.name} (${dish._id}) ${block.reason}, so it was not added.`, 422, { dish_id: dish._id, declared_allergens: dish.allergens, veg_type: dish.veg_type, jain_friendly: dish.jain_friendly });
  if (!restaurant.is_open) throw new AppError('RESTAURANT_CLOSED', `${restaurant.name} is closed and is not taking orders.`, 409);
}

export interface AddToCartInput { dish_id: string; quantity: number; mode: 'add' | 'set'; replace_cart: boolean }

export async function addToCart(user: UserDoc, input: AddToCartInput): Promise<CartView> {
  const c = await db();
  const dishId = input.dish_id.trim().toUpperCase();
  const dish = await c.dishes.findOne({ _id: dishId });
  if (!dish) throw new AppError('DISH_NOT_FOUND', `No dish has the id ${input.dish_id}.`, 404);
  const restaurant = await c.restaurants.findOne({ _id: dish.restaurant_id });
  if (!restaurant) throw new AppError('RESTAURANT_NOT_FOUND', 'The restaurant for this dish was not found.', 404);
  const removing = input.mode === 'set' && input.quantity === 0;
  if (!removing) {
    if (input.quantity < 1) throw new AppError('VALIDATION_ERROR', 'quantity must be at least 1. To remove a dish use mode "set" with quantity 0.');
    assertOrderable(dish, restaurant, user.profile);
  }

  // Optimistic concurrency: retry if another request changed the cart in between.
  for (let attempt = 0; attempt < 6; attempt++) {
    const cart = await readCart(user._id);
    let items: CartItem[] = cart.items;
    const other = items.length ? await c.dishes.findOne({ _id: items[0]!.dish_id }) : null;
    if (!removing && other && other.restaurant_id !== dish.restaurant_id) {
      if (!input.replace_cart) {
        const current = await c.restaurants.findOne({ _id: other.restaurant_id });
        throw new AppError('DIFFERENT_RESTAURANT', `The cart already has items from ${current?.name ?? 'another restaurant'}. One order can only come from one restaurant. Ask the user before starting a new cart with replace_cart.`, 409);
      }
      items = [];
    }
    const existing = items.find((i) => i.dish_id === dishId)?.quantity ?? 0;
    const quantity = input.mode === 'set' ? input.quantity : existing + input.quantity;
    if (quantity > MAX_QUANTITY) throw new AppError('QUANTITY_LIMIT', `At most ${MAX_QUANTITY} of one dish can be ordered at a time.`, 422);
    const next = existing
      ? items.map((i) => (i.dish_id === dishId ? { dish_id: dishId, quantity } : i)).filter((i) => i.quantity > 0)
      : quantity > 0 ? [...items, { dish_id: dishId, quantity }] : items;
    if (await writeCart(cart, next)) {
      await invalidateConfirmations(user._id);
      return (await resolveCart(user._id, user.profile)).view;
    }
  }
  throw new AppError('CART_CHANGED', 'The cart is being changed elsewhere. Please try again.', 409);
}

async function writeCart(cart: CartDoc, items: CartItem[]): Promise<boolean> {
  const c = await db();
  if (cart.version === 0) {
    try {
      await c.carts.insertOne({ _id: cart._id, items, version: 1, updated_at: new Date() });
      return true;
    } catch (err) {
      if ((err as { code?: number }).code === 11000) return false;
      throw err;
    }
  }
  const res = await c.carts.updateOne({ _id: cart._id, version: cart.version }, { $set: { items, updated_at: new Date() }, $inc: { version: 1 } });
  return res.modifiedCount === 1;
}
