import type { DishView, Profile, RestaurantHit, RestaurantView } from '@twiggy/shared';
import { db, type DishDoc, type RestaurantDoc } from '../db/mongo';
import { AppError } from '../utils/errors';
import { travel } from './eta';
import { allergenWarnings, checkDish } from './policy';
import { cleanDescription } from './untrusted';

interface Snapshot { at: number; restaurants: RestaurantDoc[]; menus: Map<string, DishDoc[]> }
const CACHE_MS = 30_000;
let snapshot: Snapshot | null = null;

/** Browsing reads a short-lived in-memory copy of the database. Cart and order checks always read the database itself. */
async function catalogue(): Promise<Snapshot> {
  if (snapshot && Date.now() - snapshot.at < CACHE_MS) return snapshot;
  const c = await db();
  const [restaurants, dishes] = await Promise.all([c.restaurants.find().sort({ _id: 1 }).toArray(), c.dishes.find().sort({ _id: 1 }).toArray()]);
  const menus = new Map<string, DishDoc[]>();
  for (const d of dishes) {
    const list = menus.get(d.restaurant_id);
    if (list) list.push(d); else menus.set(d.restaurant_id, [d]);
  }
  return (snapshot = { at: Date.now(), restaurants, menus });
}
export function clearCatalogueCache() { snapshot = null; }

function restaurantView(r: RestaurantDoc, profile: Profile): RestaurantView {
  return {
    id: r._id, name: r.name, city: r.city, cuisine: r.cuisine, description: cleanDescription(r.description).text,
    rating: r.rating, open_hours: r.open_hours, is_open: r.is_open, price_band: r.price_band, ...travel(profile, r),
  };
}

function dishView(d: DishDoc, r: RestaurantDoc, travelMinutes: number, profile: Profile): DishView {
  const reasons = checkDish(d, profile).map((b) => b.reason);
  if (!r.is_open) reasons.push('the restaurant is closed');
  const { _id, ...rest } = d;
  return { id: _id, ...rest, eta_minutes: d.prep_minutes + travelMinutes, orderable: reasons.length === 0, blocked_reasons: reasons };
}

export interface SearchFilters {
  query?: string; city?: string; cuisine?: string; veg_only?: boolean; jain_only?: boolean;
  max_price?: number; max_price_band?: number; min_rating?: number; max_eta_minutes?: number;
  min_spice?: number; max_spice?: number; open_only?: boolean;
  sort_by?: 'relevance' | 'rating' | 'eta' | 'price'; limit?: number;
}

const STOP = new Set(['a', 'an', 'the', 'some', 'and', 'with', 'of', 'for', 'in', 'food', 'dish', 'dishes', 'please', 'restaurant', 'restaurants']);
const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map((w) => (w.length > 3 ? w.replace(/s$/, '') : w));
const queryTokens = (q: string) => words(q).filter((w) => !STOP.has(w));
const hasAll = (hay: string[], tokens: string[]) => tokens.every((t) => hay.some((w) => w === t || (t.length >= 4 && w.startsWith(t))));

interface SearchResult {
  city: string; total_restaurants: number; restaurants: RestaurantHit[]; similarly_named_restaurants: { id: string; name: string }[];
  nothing_matched_try?: { without: string[]; restaurants: number }[];
  several_kinds?: { dishes: string[]; note: string };
  safe_alternatives?: { dish_id: string; name: string; price: number; eta_minutes: number; restaurant: string; cuisine: string }[]; hidden_for_your_safety: { reason: string; dishes: number }[]; warnings: string[];
}
/** Real, orderable dishes close to a search that found none, so nobody has to guess what else is on the menus. */
async function safeAlternatives(profile: Profile, f: SearchFilters, tokens: string[], cuisines: Set<string>) {
  const { restaurants, menus } = await catalogue();
  const options = restaurants.filter((r) => r.city === (f.city ?? profile.city) && r.is_open).flatMap((r) => {
    const { travel_minutes } = restaurantView(r, profile);
    return (menus.get(r._id) ?? [])
      .filter((d) => !checkDish(d, profile).length && d.price <= (f.max_price ?? Infinity) && !(f.veg_only && d.veg_type !== 'veg') && !(f.jain_only && !d.jain_friendly))
      .map((d) => ({ d, r, view: dishView(d, r, travel_minutes, profile), score: 2 * words(d.name).filter((w) => tokens.includes(w)).length + Number(cuisines.has(r.cuisine)) }));
  }).sort((a, b) => b.score - a.score || b.d.rating - a.d.rating || a.d.price - b.d.price);
  const seen = new Set<string>();
  return options.filter(({ d }) => { const base = d.name.replace(/\s*\(.*\)$/, ''); return !seen.has(base) && seen.add(base); }).slice(0, 3)
    .map(({ d, r, view }) => ({ dish_id: d._id, name: d.name, price: d.price, eta_minutes: view.eta_minutes, restaurant: r.name, cuisine: r.cuisine }));
}

/** For a search with no results: which one or two limits to drop, and how many open restaurants that would give. Never diet or allergens. */
async function relaxations(profile: Profile, f: SearchFilters) {
  const keys = (['query', 'cuisine', 'max_eta_minutes', 'max_price', 'min_spice', 'max_spice', 'min_rating', 'max_price_band'] as const).filter((k) => f[k] !== undefined);
  const attempt = async (drop: (typeof keys)[number][]) => {
    const without = { ...f, open_only: true, ...Object.fromEntries(drop.map((k) => [k, undefined])) };
    return { without: drop as string[], restaurants: (await searchRestaurants(profile, without, 1, false)).total_restaurants };
  };
  const useful = async (sets: (typeof keys)[number][][]) => (await Promise.all(sets.map(attempt))).filter((a) => a.restaurants > 0);
  const single = await useful(keys.map((k) => [k]));
  return single.length ? single : useful(keys.flatMap((a, i) => keys.slice(i + 1).map((b) => [a, b])));
}

export async function searchRestaurants(profile: Profile, f: SearchFilters, dishesPerRestaurant = 5, suggest = true): Promise<SearchResult> {
  const { restaurants, menus } = await catalogue();
  const city = f.city ?? profile.city;
  const tokens = f.query ? queryTokens(f.query) : [];
  const inCity = restaurants.filter((r) => r.city === city);
  const hits: RestaurantHit[] = [];
  const blocked = new Map<string, number>();
  const blockedCuisines = new Set<string>();
  const wantsDish = tokens.length > 0 || f.max_price !== undefined || f.max_eta_minutes !== undefined || f.min_spice !== undefined || f.max_spice !== undefined || f.jain_only || f.veg_only;

  for (const r of inCity) {
    if (f.cuisine && !words(r.cuisine).join(' ').includes(words(f.cuisine).join(' '))) continue;
    if (f.max_price_band && r.price_band > f.max_price_band) continue;
    if (f.min_rating && r.rating < f.min_rating) continue;
    if (f.open_only && !r.is_open) continue;
    const view = restaurantView(r, profile);
    const nameHit = tokens.length > 0 && hasAll(words(r.name), tokens);
    const matched: DishView[] = [];
    for (const d of menus.get(r._id) ?? []) {
      if (tokens.length && !nameHit && !hasAll([...words(d.name), ...words(r.cuisine)], tokens)) continue;
      if (f.veg_only && d.veg_type !== 'veg') continue;
      if (f.jain_only && !d.jain_friendly) continue;
      if (f.max_price !== undefined && d.price > f.max_price) continue;
      if (f.min_spice !== undefined && d.spice_level < f.min_spice) continue;
      if (f.max_spice !== undefined && d.spice_level > f.max_spice) continue;
      const v = dishView(d, r, view.travel_minutes, profile);
      if (f.max_eta_minutes !== undefined && v.eta_minutes > f.max_eta_minutes) continue;
      const policy = checkDish(d, profile);
      if (policy.length) {
        blockedCuisines.add(r.cuisine);
        for (const b of policy) blocked.set(b.reason, (blocked.get(b.reason) ?? 0) + 1);
        continue;
      }
      matched.push(v);
    }
    if (wantsDish && !matched.length && !nameHit) continue;
    matched.sort((a, b) => (f.sort_by === 'eta' ? a.eta_minutes - b.eta_minutes : f.sort_by === 'price' ? a.price - b.price : b.rating - a.rating) || a.price - b.price);
    hits.push({ ...view, matching_dish_count: matched.length, matching_dishes: matched.slice(0, dishesPerRestaurant) });
  }

  const eta = (h: RestaurantHit) => h.matching_dishes[0]?.eta_minutes ?? h.travel_minutes;
  const price = (h: RestaurantHit) => h.matching_dishes[0]?.price ?? Infinity;
  hits.sort((a, b) => Number(b.is_open) - Number(a.is_open)
    || (f.sort_by === 'eta' ? eta(a) - eta(b) : f.sort_by === 'price' ? price(a) - price(b) : b.rating - a.rating)
    || a.travel_minutes - b.travel_minutes);

  const limit = f.limit ?? 8;
  // Only restaurant names sharing a word with the query, so "Spice House 7" can lead to real, similarly named places.
  const similar = tokens.length && !hits.some((h) => hasAll(words(h.name), tokens))
    ? inCity.map((r) => ({ id: r._id, name: r.name, score: words(r.name).filter((w) => tokens.includes(w)).length })).filter((r) => r.score > 0).sort((a, b) => b.score - a.score).slice(0, 5).map(({ id, name }) => ({ id, name }))
    : [];
  return {
    city, total_restaurants: hits.length, restaurants: hits.slice(0, limit),
    similarly_named_restaurants: similar,
    ...(suggest && !hits.length && { nothing_matched_try: await relaxations(profile, f) }),
    ...(suggest && !hits.some((h) => h.is_open && h.matching_dish_count > 0) && { safe_alternatives: await safeAlternatives(profile, f, tokens, blockedCuisines) }),
    ...(suggest && severalKinds(f, tokens, hits)),
    hidden_for_your_safety: [...blocked].map(([reason, dishes]) => ({ reason, dishes })).sort((a, b) => b.dishes - a.dishes),
    warnings: allergenWarnings(profile),
  };
}

/** "Biryani" alone covers several dishes. Saying so in the result is more reliable than hoping a model notices. */
function severalKinds(f: SearchFilters, tokens: string[], hits: RestaurantHit[]): Pick<SearchResult, 'several_kinds'> {
  const limited = [f.max_price, f.max_price_band, f.min_rating, f.max_eta_minutes, f.min_spice, f.max_spice].some((v) => v !== undefined);
  if (!tokens.length || limited) return {};
  const open = hits.filter((h) => h.is_open && !hasAll(words(h.name), tokens));
  const kinds = [...new Set(open.flatMap((h) => h.matching_dishes.map((d) => d.name.replace(/\s*\(.*\)$/, ''))))];
  if (kinds.length < 2 || kinds.some((k) => words(k).length === tokens.length && hasAll(words(k), tokens))) return {};
  return { several_kinds: { dishes: kinds.slice(0, 6), note: 'The search words fit several different dishes. Unless the user already chose one or told you to pick, offer two or three of them with restaurant and price, ask which one, and do not change the cart yet.' } };
}

export async function getMenu(profile: Profile, restaurantId: string) {
  const { restaurants, menus } = await catalogue();
  const r = restaurants.find((x) => x._id === restaurantId.trim().toUpperCase());
  if (!r) throw new AppError('RESTAURANT_NOT_FOUND', `No restaurant has the id ${restaurantId}.`, 404);
  const view = restaurantView(r, profile);
  return { restaurant: view, dishes: (menus.get(r._id) ?? []).map((d) => dishView(d, r, view.travel_minutes, profile)), warnings: allergenWarnings(profile) };
}

export async function listCuisines(): Promise<string[]> {
  return [...new Set((await catalogue()).restaurants.map((r) => r.cuisine))].sort();
}
