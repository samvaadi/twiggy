/**
 * Delivery ETA = dish prep time + distance-based travel time.
 * Travel: haversine distance from restaurant to the user's address at an
 * average city rider speed, plus a fixed pickup/handover buffer.
 */
export const RIDER_SPEED_KMPH = 20;
export const HANDOVER_MINUTES = 5;

export const CITY_CENTRES: Record<string, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Pune: { lat: 18.5204, lng: 73.8567 },
};

const CITY_ALIASES: Record<string, string> = {
  bengaluru: "Bengaluru", bangalore: "Bengaluru", blr: "Bengaluru",
  mumbai: "Mumbai", bombay: "Mumbai",
  delhi: "Delhi", "new delhi": "Delhi",
  hyderabad: "Hyderabad",
  chennai: "Chennai", madras: "Chennai",
  pune: "Pune",
};

export function normalizeCity(city: string): string | null {
  return CITY_ALIASES[city.trim().toLowerCase()] ?? null;
}

export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function travelMinutes(distanceKm: number): number {
  return Math.ceil((distanceKm / RIDER_SPEED_KMPH) * 60) + HANDOVER_MINUTES;
}

/** ETA for an order: the slowest dish's prep time plus travel. */
export function deliveryEtaMinutes(prepMinutes: number, from: { lat: number; lng: number }, to: { lat: number; lng: number }): number {
  return prepMinutes + travelMinutes(haversineKm(from, to));
}
