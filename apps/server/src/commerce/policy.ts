import { KNOWN_ALLERGENS, normalizeAllergens, type Profile } from '@twiggy/shared';
import type { DishDoc } from '../db/mongo';

export interface PolicyBlock { code: 'ALLERGEN_BLOCKED' | 'DIET_BLOCKED'; reason: string }

/** The single place that decides whether a dish is allowed for a profile. Uses declared metadata only. */
export function checkDish(dish: Pick<DishDoc, 'name' | 'veg_type' | 'jain_friendly' | 'allergens'>, profile: Pick<Profile, 'diet' | 'allergens'>): PolicyBlock[] {
  const blocks: PolicyBlock[] = [];
  const declared = new Set(normalizeAllergens(dish.allergens));
  const hits = normalizeAllergens(profile.allergens).filter((a) => declared.has(a));
  if (hits.length) blocks.push({ code: 'ALLERGEN_BLOCKED', reason: `contains ${hits.join(', ')}, which is in your allergen list` });

  const { diet } = profile;
  if (diet === 'jain' && !dish.jain_friendly) blocks.push({ code: 'DIET_BLOCKED', reason: 'is not marked Jain-friendly' });
  else if ((diet === 'veg' || diet === 'jain') && dish.veg_type !== 'veg') blocks.push({ code: 'DIET_BLOCKED', reason: `is ${dish.veg_type}, and your diet is ${diet}` });
  else if (diet === 'eggetarian' && dish.veg_type === 'nonveg') blocks.push({ code: 'DIET_BLOCKED', reason: 'is non-vegetarian, and your diet is eggetarian' });
  return blocks;
}

/** Allergens the dataset never declares cannot be checked, so we must say so instead of claiming safety. */
export function unverifiableAllergens(profile: Pick<Profile, 'allergens'>): string[] {
  return profile.allergens.filter((a) => !(KNOWN_ALLERGENS as readonly string[]).includes(a));
}
export function allergenWarnings(profile: Pick<Profile, 'allergens'>): string[] {
  const u = unverifiableAllergens(profile);
  return u.length ? [`The catalogue has no data on: ${u.join(', ')}. We cannot tell whether any dish is safe for that allergy; please check with the restaurant.`] : [];
}
