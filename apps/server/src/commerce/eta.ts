import { CITY_AREAS, type Profile } from '@twiggy/shared';

/**
 * Our ETA model (an implementation choice, not an official formula):
 *   road distance = straight-line distance x 1.3
 *   travel time   = road distance at 25 km/h, rounded up
 *   ETA           = longest prep time in the order + travel time
 */
export const ROAD_FACTOR = 1.3;
export const SPEED_KMH = 25;

const rad = (d: number) => (d * Math.PI) / 180;
export function haversineKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const s = Math.sin(rad(bLat - aLat) / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(rad(bLng - aLng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(s));
}

/** The area the user picked, or the centre of their city when they have not picked one. */
export function userLocation(profile: Profile): { lat: number; lng: number; basis: 'area' | 'city_centre' } {
  const city = CITY_AREAS[profile.city];
  const area = profile.area ? city.areas[profile.area] : undefined;
  const [lat, lng] = area ?? city.centre;
  return { lat, lng, basis: area ? 'area' : 'city_centre' };
}

export function travel(profile: Profile, r: { lat: number; lng: number }) {
  const u = userLocation(profile);
  const km = haversineKm(u.lat, u.lng, r.lat, r.lng);
  return { distance_km: Math.round(km * 10) / 10, travel_minutes: Math.ceil(((km * ROAD_FACTOR) / SPEED_KMH) * 60) };
}

export function deliverTo(profile: Profile): string {
  const place = [profile.address, profile.area, profile.city].filter(Boolean).join(', ');
  return profile.address || profile.area ? place : `${profile.city} city centre (no address on file)`;
}
