/** Optional delivery fee (DELIVERY_FEE_ENABLED): flat ₹30, plus ₹8 for each km beyond 3 km, capped at ₹80. */
export const BASE_FEE = 30;
export const FREE_KM = 3;
export const PER_KM = 8;
export const MAX_FEE = 80;

export function deliveryFee(distanceKm: number): number {
  return Math.min(MAX_FEE, BASE_FEE + Math.ceil(Math.max(0, distanceKm - FREE_KM) * PER_KM));
}
