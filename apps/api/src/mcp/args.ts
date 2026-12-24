import type { z } from "zod";

/** Other names models use for our arguments. Applied only when the tool has the target and the caller left it out. */
const ALIASES: Record<string, string> = {
  qty: "quantity", count: "quantity", amount: "quantity", item_id: "dish_id", dish: "dish_id", restaurant: "restaurant_id",
  confirmation: "confirmation_id", order: "order_id", q: "query", search: "query", allergens: "exclude_allergens",
};

/**
 * Repairs the harmless mistakes models make in tool arguments, guided by the tool's own schema:
 * dishId → dish_id, null for "not given", "2" for 2, "peanut" for ["peanut"].
 * Anything else is left alone, so the strict schema still rejects unknown arguments such as an address.
 */
export function repairArgs(schema: z.ZodObject, raw: unknown): unknown {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) return raw;
  const shape = schema.shape as Record<string, z.ZodType>;
  const given = Object.entries(raw).filter(([, v]) => v !== null && v !== undefined);
  const out: Record<string, unknown> = {};
  for (const [key, value] of given) {
    const snake = key.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
    const alias = ALIASES[snake];
    const name = shape[key] ? key : shape[snake] ? snake : alias && shape[alias] && !(alias in raw) ? alias : key;
    out[name] = shape[name] ? repairValue(shape[name], value) : value;
  }
  return out;
}

function repairValue(type: z.ZodType, value: unknown): unknown {
  const fits = (v: unknown) => type.safeParse(v).success;
  if (fits(value)) return value;
  const candidates: unknown[] = [];
  if (typeof value === "string") {
    try { candidates.push(JSON.parse(value.trim().toLowerCase())); } catch { /* not JSON, so it stays text */ }
    candidates.push(value.trim().toLowerCase(), value.split(",").map((s) => s.trim()).filter(Boolean));
  } else if (typeof value === "number") candidates.push(String(value));
  const good = candidates.find(fits);
  return good === undefined ? value : good;
}
