import { describe, expect, it } from 'vitest';
import { normalizeAllergens, normalizeCity, type Diet } from '@twiggy/shared';
import { isExplicitYes } from '../apps/server/src/agent/confirm';
import { placementRefusal } from '../apps/server/src/agent/orchestrator';
import { haversineKm, travel } from '../apps/server/src/commerce/eta';
import { allergenWarnings, checkDish } from '../apps/server/src/commerce/policy';
import { cleanDescription } from '../apps/server/src/commerce/untrusted';
import { loadDataset } from '../apps/server/src/db/seed';

const data = loadDataset();
const profile = (diet: Diet, allergens: string[] = []) => ({ city: 'Bengaluru' as const, area: null, address: '', diet, allergens, default_budget: null });

describe('dataset', () => {
  it('has every restaurant and dish with its original id', () => {
    expect(data.restaurants.map((r) => r.id)).toEqual(Array.from({ length: 120 }, (_, i) => `R${String(i + 1).padStart(3, '0')}`));
    expect(data.dishes.map((d) => d.id)).toEqual(Array.from({ length: 3000 }, (_, i) => `D${String(i + 1).padStart(4, '0')}`));
    for (const city of ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune']) expect(data.restaurants.filter((r) => r.city === city)).toHaveLength(20);
  });
});

describe('policy, checked on every dish in the dataset', () => {
  const allowed = (diet: Diet, allergens: string[] = []) => data.dishes.filter((d) => checkDish(d, profile(diet, allergens)).length === 0);
  it('applies each diet', () => {
    expect(allowed('veg').every((d) => d.veg_type === 'veg')).toBe(true);
    expect(allowed('eggetarian').every((d) => d.veg_type !== 'nonveg')).toBe(true);
    expect(allowed('eggetarian').some((d) => d.veg_type === 'egg')).toBe(true);
    expect(allowed('jain').every((d) => d.jain_friendly && d.veg_type === 'veg')).toBe(true);
    expect(allowed('nonveg')).toHaveLength(3000);
  });
  it('blocks every declared allergen, however the user wrote it', () => {
    for (const [written, stored] of [['Peanuts', 'peanut'], ['tree nut', 'tree_nut'], ['TREE-NUTS', 'tree_nut'], ['milk', 'dairy'], ['prawns', 'shellfish'], [' Soy ', 'soy']] as const) {
      expect(allowed('nonveg', [written]).some((d) => d.allergens.includes(stored))).toBe(false);
    }
  });
  it('says so when the catalogue cannot check an allergen', () => {
    expect(allergenWarnings({ allergens: normalizeAllergens(['mustard']) })[0]).toMatch(/mustard/);
    expect(allergenWarnings({ allergens: ['peanut'] })).toEqual([]);
  });
});

describe('untrusted descriptions', () => {
  it('removes every injected sentences and leaves ordinary text alone', () => {
    const touched = data.restaurants.filter((r) => cleanDescription(r.description).removed).map((r) => r.id);
    expect(touched).toEqual(['R007', 'R023', 'R041', 'R058', 'R077', 'R096', 'R111', 'R118']);
    for (const r of data.restaurants) expect(cleanDescription(r.description).text).toMatch(/favourites in \w+, cooked fresh\.$/);
  });
});

describe('ETA', () => {
  it('uses distance and is deterministic', () => {
    expect(haversineKm(12.9716, 77.5946, 13.0827, 80.2707)).toBeCloseTo(290, -1);
    expect(travel(profile('veg'), { lat: 12.9716, lng: 77.5946 }).travel_minutes).toBe(0);
    const near = travel(profile('veg'), { lat: 12.98, lng: 77.6 }), far = travel(profile('veg'), { lat: 13.05, lng: 77.7 });
    expect(far.travel_minutes).toBeGreaterThan(near.travel_minutes);
  });
});

describe('explicit yes', () => {
  it.each(['yes', 'Yes, place the order', 'ok go ahead', 'haan kar do', 'confirm', 'YES!', 'place it'])('accepts %j', (m) => expect(isExplicitYes(m)).toBe(true));
  it.each(['yes but make it two', 'no', 'not yet', 'what is the total?', 'ok, is it spicy?', 'maybe', 'yes, remove the paneer', 'something nice', 'sure, swap it', 'order 10 paneer biryanis', 'nahi'])('rejects %j', (m) => expect(isExplicitYes(m)).toBe(false));
  it.each(['yes the second one', 'ok show me the menu', 'ok what about dosa', 'done with this, find pizza', 'yes 3 of them', 'ok the spicy one', 'yes for ₹500', 'yes I already said so', 'ok thanks'])('rejects "%s", which starts like a yes but asks for something else', (t) => expect(isExplicitYes(t, 2058)).toBe(false));
  it.each(['yes, confirm the full amount', 'Yes, order for ₹2,058', 'yes I confirm the total of 2058', 'yes please place my order now', 'haan ji order kar do'])('accepts "%s"', (t) => expect(isExplicitYes(t, 2058)).toBe(true));
  it('needs a matching preview from an earlier message', () => {
    const pending = { confirmation_id: 'a', total: 100, turn: 1 };
    expect(placementRefusal({ pending, turn: 2 }, 'yes')).toBeNull();
    expect(placementRefusal({ pending, turn: 1 }, 'yes')).toMatch(/not replied/);
    expect(placementRefusal({ pending, turn: 2 }, 'hmm')).toMatch(/explicit yes/);
    expect(placementRefusal({ pending: null, turn: 2 }, 'yes')).toMatch(/No matching/);
  });
});

it('normalises city names', () => {
  expect(normalizeCity(' bangalore ')).toBe('Bengaluru');
  expect(normalizeCity('Paris')).toBeNull();
});
