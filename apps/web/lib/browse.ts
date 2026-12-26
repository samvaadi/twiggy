/** Filtering and sorting for the menu tab. The API has already removed dishes the user cannot eat. */
import type { MenuOutput } from "../../api/src/schemas";

export type Dish = MenuOutput["dishes"][number];
export interface Place { id: string; name: string; cuisine: string; rating: number; distanceKm: number; dishes: Dish[]; hidden: number }
export type Sort = "fastest" | "cheapest" | "rated";
export interface Filters { text: string; cuisine: string; sort: Sort; quick: boolean; cheap: boolean; spicy: boolean; mild: boolean }

export const NO_FILTERS: Filters = { text: "", cuisine: "", sort: "fastest", quick: false, cheap: false, spicy: false, mild: false };
export const QUICK_MINUTES = 30;
export const CHEAP_RUPEES = 200;

export const toPlace = (m: MenuOutput): Place => ({
  id: m.restaurant.restaurant_id, name: m.restaurant.name, cuisine: m.restaurant.cuisine, rating: m.restaurant.rating,
  distanceKm: m.restaurant.distance_km, dishes: m.dishes, hidden: m.hidden_unsafe_count,
});

const ORDER: Record<Sort, (a: Dish, b: Dish) => number> = {
  fastest: (a, b) => a.eta_minutes - b.eta_minutes || b.rating - a.rating,
  cheapest: (a, b) => a.price - b.price || b.rating - a.rating,
  rated: (a, b) => b.rating - a.rating || a.eta_minutes - b.eta_minutes,
};

/**
 * Restaurants with the dishes that match, both in the chosen order. Dishes with the words in their own name come first:
 * a restaurant called Dosa Point may not sell dosa. Its other dishes are listed only when the restaurant's name or cuisine matches.
 */
export function browse(places: Place[], f: Filters): Place[] {
  const words = f.text.toLowerCase().split(/\s+/).filter(Boolean);
  const has = (text: string) => words.every((w) => text.toLowerCase().includes(w));
  const by = ORDER[f.sort];
  return places
    .filter((p) => !f.cuisine || p.cuisine === f.cuisine)
    .map((p) => {
      const byDish = p.dishes.some((d) => has(d.name));
      const dishes = p.dishes.filter((d) => has(byDish ? d.name : `${d.name} ${p.name} ${p.cuisine}`)
        && (!f.quick || d.eta_minutes <= QUICK_MINUTES) && (!f.cheap || d.price <= CHEAP_RUPEES)
        && (!f.spicy || d.spice_level >= 3) && (!f.mild || d.spice_level <= 2)).sort(by);
      return { ...p, dishes, byDish };
    })
    .filter((p) => p.dishes.length)
    .sort((a, b) => Number(b.byDish) - Number(a.byDish) || (f.sort === "rated" ? b.rating - a.rating : 0) || by(a.dishes[0]!, b.dishes[0]!) || a.name.localeCompare(b.name));
}

/** "25 min", or "25–40 min" when dishes differ. */
export function etaRange(dishes: Dish[]): string {
  const times = dishes.map((d) => d.eta_minutes);
  const [low, high] = [Math.min(...times), Math.max(...times)];
  return low === high ? `${low} min` : `${low}–${high} min`;
}
