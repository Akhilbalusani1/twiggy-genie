import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { logger } from '../utils/logger';
import type { Collections } from './mongo';

const restaurantRow = z.object({
  id: z.string().regex(/^R\d{3}$/), name: z.string(), city: z.string(), cuisine: z.string(), description: z.string(),
  lat: z.number(), lng: z.number(), rating: z.number(), open_hours: z.string(), is_open: z.boolean(), price_band: z.number().int().min(1).max(4),
});
// The dataset README says spice is 1 to 5, but some dishes carry 0 (not spicy). We keep the source values.
const dishRow = z.object({
  id: z.string().regex(/^D\d{4}$/), restaurant_id: z.string(), name: z.string(), veg_type: z.enum(['veg', 'egg', 'nonveg']), jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5), allergens: z.array(z.string()), price: z.number().positive(), prep_minutes: z.number().nonnegative(), rating: z.number(),
});

export function datasetDir(): string {
  const candidates = [process.cwd(), path.resolve(import.meta.dirname, '../../..'), path.resolve(import.meta.dirname, '../../../..')];
  for (const base of candidates) {
    const dir = path.join(base, 'data', 'twiggy_genie_v1');
    if (existsSync(path.join(dir, 'restaurants.json'))) return dir;
  }
  throw new Error('Dataset folder data/twiggy_genie_v1 was not found');
}

/** Reads and validates the supplied dataset, including dish -> restaurant references. */
export function loadDataset() {
  const dir = datasetDir();
  const rawR = readFileSync(path.join(dir, 'restaurants.json'), 'utf8');
  const rawD = readFileSync(path.join(dir, 'dishes.json'), 'utf8');
  const restaurants = z.array(restaurantRow).parse(JSON.parse(rawR));
  const dishes = z.array(dishRow).parse(JSON.parse(rawD));
  const ids = new Set(restaurants.map((r) => r.id));
  const orphan = dishes.find((d) => !ids.has(d.restaurant_id));
  if (orphan) throw new Error(`Dish ${orphan.id} points to missing restaurant ${orphan.restaurant_id}`);
  return { restaurants, dishes, checksum: createHash('sha256').update(rawR).update(rawD).digest('hex') };
}

/** Idempotent: does nothing when this exact dataset is already present, unless forced. */
export async function seedCatalogue(c: Collections, force = false) {
  const { restaurants, dishes, checksum } = loadDataset();
  const meta = await c.meta.findOne({ _id: 'catalogue' });
  if (!force && meta?.value === checksum) return { seeded: false, restaurants: restaurants.length, dishes: dishes.length };
  await c.restaurants.bulkWrite(restaurants.map(({ id, ...r }) => ({ replaceOne: { filter: { _id: id }, replacement: r, upsert: true } })));
  await c.dishes.bulkWrite(dishes.map(({ id, ...d }) => ({ replaceOne: { filter: { _id: id }, replacement: d, upsert: true } })));
  await c.meta.updateOne({ _id: 'catalogue' }, { $set: { value: checksum } }, { upsert: true });
  logger.info({ restaurants: restaurants.length, dishes: dishes.length }, 'catalogue seeded');
  return { seeded: true, restaurants: restaurants.length, dishes: dishes.length };
}
