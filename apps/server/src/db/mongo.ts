import { MongoClient, type Collection, type Db } from 'mongodb';
import type { CartLine, OrderStatus, Profile, VegType } from '@twiggy/shared';
import { env } from '../config/env';
import { seedCatalogue } from './seed';

export interface RestaurantDoc { _id: string; name: string; city: string; cuisine: string; description: string; lat: number; lng: number; rating: number; open_hours: string; is_open: boolean; price_band: number }
export interface DishDoc { _id: string; restaurant_id: string; name: string; veg_type: VegType; jain_friendly: boolean; spice_level: number; allergens: string[]; price: number; prep_minutes: number; rating: number }
export interface UserDoc { _id: string; kind: 'web' | 'eval'; email?: string; password_hash?: string; profile: Profile; created_at: Date }
export interface SessionDoc { _id: string; user_id: string; kind: 'web' | 'mcp' | 'eval'; created_at: Date; expires_at: Date }
export interface CartItem { dish_id: string; quantity: number }
export interface CartDoc { _id: string; items: CartItem[]; version: number; updated_at: Date }
export interface ConfirmationDoc {
  /** SHA-256 of the opaque id. The raw id is only ever returned to the caller. */
  _id: string; user_id: string; cart_version: number; cart_hash: string; total: number;
  renewed: boolean; created_at: Date; expires_at: Date; used_at: Date | null; invalidated_at: Date | null;
}
export interface OrderDoc {
  _id: string; user_id: string; confirmation_hash: string; restaurant: { id: string; name: string }; items: CartLine[];
  subtotal: number; delivery_fee: number; total: number; deliver_to: string; eta_minutes: number;
  status: OrderStatus; history: { status: OrderStatus; at: Date }[]; placed_at: Date;
}
export type HistoryEntry =
  | { role: 'user'; text: string; at: Date }
  | { role: 'assistant'; text: string; calls: { id: string; name: string; args: Record<string, unknown> }[]; at: Date }
  | { role: 'tool'; results: { id: string; name: string; content: string; is_error: boolean; summary: string }[]; at: Date };
export interface ConversationDoc {
  _id: string; history: HistoryEntry[]; turn: number; updated_at: Date;
  /** The one preview the user has been shown and may say yes to. */
  pending: { confirmation_id: string; total: number; turn: number; renewed?: boolean } | null;
}

export interface Collections {
  restaurants: Collection<RestaurantDoc>; dishes: Collection<DishDoc>; users: Collection<UserDoc>; sessions: Collection<SessionDoc>;
  carts: Collection<CartDoc>; confirmations: Collection<ConfirmationDoc>; orders: Collection<OrderDoc>;
  conversations: Collection<ConversationDoc>; meta: Collection<{ _id: string; value: string }>;
}

let client: MongoClient | null = null;
let ready: Promise<Collections> | null = null;

function collections(db: Db): Collections {
  return {
    restaurants: db.collection('restaurants'), dishes: db.collection('dishes'), users: db.collection('users'), sessions: db.collection('sessions'),
    carts: db.collection('carts'), confirmations: db.collection('confirmations'), orders: db.collection('orders'),
    conversations: db.collection('conversations'), meta: db.collection('meta'),
  };
}

async function ensureIndexes(c: Collections) {
  await Promise.all([
    c.dishes.createIndex({ restaurant_id: 1 }),
    c.restaurants.createIndex({ city: 1, cuisine: 1 }),
    c.users.createIndex({ email: 1 }, { unique: true, partialFilterExpression: { email: { $type: 'string' } } }),
    c.sessions.createIndex({ expires_at: 1 }, { expireAfterSeconds: 0 }),
    c.sessions.createIndex({ user_id: 1 }),
    c.confirmations.createIndex({ user_id: 1 }),
    c.confirmations.createIndex({ expires_at: 1 }, { expireAfterSeconds: 86_400 }),
    c.orders.createIndex({ user_id: 1, placed_at: -1 }),
    c.orders.createIndex({ confirmation_hash: 1 }, { unique: true }),
    c.orders.createIndex({ status: 1 }),
  ]);
}

async function connect(): Promise<Collections> {
  if (!env.MONGODB_URI) throw new Error('MONGODB_URI is not set');
  client = new MongoClient(env.MONGODB_URI, { maxPoolSize: 10, serverSelectionTimeoutMS: 10_000 });
  await client.connect();
  const c = collections(client.db(env.MONGODB_DB));
  await ensureIndexes(c);
  await seedCatalogue(c);
  return c;
}

/** Connects once per process, creating indexes and seeding the catalogue when needed. */
export function db(): Promise<Collections> {
  ready ??= connect().catch((err) => { ready = null; throw err; });
  return ready;
}

export function mongoClient(): MongoClient {
  if (!client) throw new Error('Database is not connected');
  return client;
}

export async function closeDb() {
  await client?.close();
  client = null;
  ready = null;
}
