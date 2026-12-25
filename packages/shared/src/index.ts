import { z } from 'zod';

export const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'] as const;
export const DIETS = ['veg', 'jain', 'eggetarian', 'nonveg'] as const;
export const KNOWN_ALLERGENS = ['dairy', 'egg', 'gluten', 'peanut', 'shellfish', 'soy', 'tree_nut'] as const;
export const ORDER_STATUSES = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const;
export const HIGH_VALUE_THRESHOLD = 2000;

export type City = (typeof CITIES)[number];
export type Diet = (typeof DIETS)[number];
export type VegType = 'veg' | 'egg' | 'nonveg';
export type OrderStatus = (typeof ORDER_STATUSES)[number] | 'CANCELLED';

/** City centres and well-known areas. Approximate public coordinates, used for ETA only. */
export const CITY_AREAS: Record<City, { centre: [number, number]; areas: Record<string, [number, number]> }> = {
  Bengaluru: { centre: [12.9716, 77.5946], areas: { Koramangala: [12.9352, 77.6245], Indiranagar: [12.9784, 77.6408], Jayanagar: [12.9308, 77.5838], Whitefield: [12.9698, 77.75], Hebbal: [13.0358, 77.597] } },
  Mumbai: { centre: [19.076, 72.8777], areas: { Bandra: [19.0596, 72.8295], Andheri: [19.1136, 72.8697], Powai: [19.1176, 72.906], Dadar: [19.0178, 72.8478], Chembur: [19.0522, 72.9005] } },
  Delhi: { centre: [28.6139, 77.209], areas: { 'Connaught Place': [28.6315, 77.2167], 'Hauz Khas': [28.5494, 77.2001], 'Karol Bagh': [28.6514, 77.1907], Saket: [28.5245, 77.2066], 'Laxmi Nagar': [28.6304, 77.2773] } },
  Hyderabad: { centre: [17.385, 78.4867], areas: { 'Banjara Hills': [17.4126, 78.4392], Madhapur: [17.4483, 78.3915], Secunderabad: [17.4399, 78.4983], Charminar: [17.3616, 78.4747], Begumpet: [17.4447, 78.4664] } },
  Chennai: { centre: [13.0827, 80.2707], areas: { 'T. Nagar': [13.0418, 80.2341], Adyar: [13.0012, 80.2565], Mylapore: [13.0368, 80.2676], 'Anna Nagar': [13.085, 80.2101], Velachery: [12.9815, 80.218] } },
  Pune: { centre: [18.5204, 73.8567], areas: { 'Koregaon Park': [18.5362, 73.8939], Kothrud: [18.5074, 73.8077], 'Viman Nagar': [18.5679, 73.9143], Hadapsar: [18.5089, 73.926], Shivajinagar: [18.5308, 73.8475] } },
};

const CITY_ALIASES: Record<string, City> = { bangalore: 'Bengaluru', bombay: 'Mumbai', 'new delhi': 'Delhi', madras: 'Chennai', poona: 'Pune' };

export function normalizeCity(input: string): City | null {
  const key = input.trim().toLowerCase();
  return CITIES.find((c) => c.toLowerCase() === key) ?? CITY_ALIASES[key] ?? null;
}

/** Explicit synonyms only. Never fuzzy: a near miss must not silently drop an allergen. */
const ALLERGEN_ALIASES: Record<string, string[]> = {
  peanuts: ['peanut'], groundnut: ['peanut'], groundnuts: ['peanut'],
  tree_nuts: ['tree_nut'], treenut: ['tree_nut'], treenuts: ['tree_nut'],
  cashew: ['tree_nut'], cashews: ['tree_nut'], almond: ['tree_nut'], almonds: ['tree_nut'], walnut: ['tree_nut'], walnuts: ['tree_nut'], pistachio: ['tree_nut'], pistachios: ['tree_nut'],
  nut: ['peanut', 'tree_nut'], nuts: ['peanut', 'tree_nut'],
  milk: ['dairy'], lactose: ['dairy'], eggs: ['egg'], wheat: ['gluten'], soya: ['soy'], soybean: ['soy'], soybeans: ['soy'],
  prawn: ['shellfish'], prawns: ['shellfish'], shrimp: ['shellfish'], crab: ['shellfish'],
};

export function normalizeAllergens(input: readonly string[]): string[] {
  const out = new Set<string>();
  for (const raw of input) {
    const key = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
    if (!key || key === 'none') continue;
    for (const a of ALLERGEN_ALIASES[key] ?? [key]) out.add(a);
  }
  return [...out].sort();
}

export const citySchema = z.string().max(60).transform((v, ctx) => {
  const c = normalizeCity(v);
  if (!c) {
    ctx.addIssue({ code: 'custom', message: `city must be one of ${CITIES.join(', ')}` });
    return z.NEVER;
  }
  return c;
});
export const allergensSchema = z.array(z.string().max(40)).max(20).transform(normalizeAllergens);
export const budgetSchema = z.number().positive().max(100_000);

export const profileSchema = z.object({
  city: citySchema,
  area: z.string().max(60).nullish(),
  address: z.string().trim().max(200).default(''),
  diet: z.enum(DIETS),
  allergens: allergensSchema.default([]),
  default_budget: budgetSchema.nullish(),
});
export type ProfileInput = z.input<typeof profileSchema>;

export const signupSchema = z.object({
  email: z.email().max(200).transform((e) => e.toLowerCase()),
  password: z.string().min(8, 'Use at least 8 characters').max(72, 'Use at most 72 characters'),
  profile: profileSchema.optional(),
});
export const loginSchema = z.object({ email: z.string().max(200).transform((e) => e.trim().toLowerCase()), password: z.string().max(200) });

export const evalTokenSchema = z.object({
  diet: z.enum(DIETS),
  allergens: allergensSchema.default([]),
  city: citySchema,
  budget: budgetSchema.nullish(),
});

/* ---------- API view types, shared by server and web ---------- */
export interface Profile { city: City; area: string | null; address: string; diet: Diet; allergens: string[]; default_budget: number | null }
export interface UserView { id: string; email: string | null; profile: Profile }

export interface DishView {
  id: string; restaurant_id: string; name: string; veg_type: VegType; jain_friendly: boolean; spice_level: number;
  allergens: string[]; price: number; prep_minutes: number; rating: number; eta_minutes: number;
  /** false when the caller's diet or allergens, or a closed restaurant, block it */
  orderable: boolean; blocked_reasons: string[];
}
export interface RestaurantView {
  id: string; name: string; city: string; cuisine: string; description: string; rating: number; open_hours: string;
  is_open: boolean; price_band: number; distance_km: number; travel_minutes: number;
}
export interface RestaurantHit extends RestaurantView { matching_dish_count: number; matching_dishes: DishView[] }

export interface CartLine { dish_id: string; name: string; veg_type: VegType; spice_level: number; allergens: string[]; quantity: number; unit_price: number; line_total: number }
export interface CartView {
  restaurant: { id: string; name: string; is_open: boolean } | null;
  items: CartLine[]; subtotal: number; delivery_fee: number; total: number; currency: 'INR';
  eta_minutes: number | null; warnings: string[];
}
export interface PreviewView extends CartView {
  confirmation_id: string; expires_at: string; deliver_to: string;
  requires_renewed_confirmation: boolean; message: string;
}
export interface OrderView {
  order_id: string; status: OrderStatus; restaurant: { id: string; name: string }; items: CartLine[];
  subtotal: number; delivery_fee: number; total: number; currency: 'INR'; deliver_to: string;
  eta_minutes: number; placed_at: string; can_cancel: boolean; simulated: true;
  history: { status: OrderStatus; at: string }[];
}

/** Events streamed from POST /api/chat (one JSON object per SSE data line). */
export type ChatEvent =
  | { type: 'text'; delta: string }
  | { type: 'tool_start'; id: string; tool: string; label: string }
  | { type: 'tool_end'; id: string; tool: string; ok: boolean; summary: string }
  | { type: 'cart'; cart: CartView }
  | { type: 'preview'; preview: PreviewView }
  /** The first yes to an order above ₹2,000: same preview, new confirmation. */
  | { type: 'renewed'; confirmation_id: string; expires_at: string }
  | { type: 'order'; order: OrderView }
  | { type: 'error'; message: string; retryable: boolean }
  | { type: 'done' };
export interface ChatMessageView { role: 'user' | 'assistant'; text: string; tools: { tool: string; ok: boolean; summary: string }[]; at: string }
