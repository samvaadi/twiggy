/** What the user likes, worked out from their past orders. Nothing extra is stored. */
import type { ListOrdersOutput } from "../../../api/src/schemas";
import { type Meal, mealAt } from "./daytime";

type PastOrder = ListOrdersOutput["orders"][number];
export type Favourite = Pick<PastOrder, "restaurant" | "items">;

/** Someone who has just ordered a dish does not want it suggested again. */
const RECENT_MS = 3 * 60 * 60_000;

const kept = (orders: PastOrder[]) => orders.filter((o) => o.status !== "CANCELLED" && o.items.length);

export const lastOrder = (orders: PastOrder[]): Favourite | null => kept(orders)[0] ?? null;

/** The most common value. Orders come newest first, so a tie goes to the most recent. */
function mostCommon(values: string[]): { value: string; times: number } | null {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best: { value: string; times: number } | null = null;
  for (const [value, times] of counts) if (!best || times > best.times) best = { value, times };
  return best;
}

const dishSet = (o: PastOrder) => o.items.map((i) => i.dish_id).sort().join();

/** The dishes most often ordered together, with the quantities of the latest such order. */
export function usualOrder(orders: PastOrder[]): Favourite | null {
  const past = kept(orders);
  const top = mostCommon(past.map(dishSet));
  return past.find((o) => dishSet(o) === top?.value) ?? null;
}

/** A dish ordered at least twice at this time of day, unless it was ordered in the last few hours. */
export function favouriteFor(meal: Meal, orders: PastOrder[], now: Date): Favourite | null {
  const past = kept(orders);
  const recent = new Set(past.filter((o) => now.getTime() - Date.parse(o.placed_at) < RECENT_MS).flatMap((o) => o.items.map((i) => i.dish_id)));
  const atMeal = past.filter((o) => mealAt(new Date(o.placed_at)) === meal);
  const top = mostCommon(atMeal.flatMap((o) => o.items.map((i) => i.dish_id)).filter((id) => !recent.has(id)));
  if (!top || top.times < 2) return null;
  const order = atMeal.find((o) => o.items.some((i) => i.dish_id === top.value))!;
  return { restaurant: order.restaurant, items: order.items.filter((i) => i.dish_id === top.value) };
}
