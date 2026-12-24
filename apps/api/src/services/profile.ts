import { sql } from "drizzle-orm";
import { z } from "zod";
import type { DB } from "../db/client";
import { restaurants } from "../db/schema";
import { normalizeAllergens } from "../domain/allergens";
import { CITY_CENTRES, normalizeCity } from "../domain/geo";
import type { Diet } from "../domain/guardrails";

/** Compared after removing case, spaces and punctuation, so "Non-Vegetarian" and "non veg" are the same. */
const DIET_ALIASES: Record<string, Diet> = {
  veg: "veg", vegetarian: "veg", pureveg: "veg", purevegetarian: "veg",
  jain: "jain", jainveg: "jain", jainvegetarian: "jain",
  eggetarian: "eggetarian", eggitarian: "eggetarian", egg: "eggetarian", ovo: "eggetarian", ovovegetarian: "eggetarian",
  nonveg: "nonveg", nonvegetarian: "nonveg", omnivore: "nonveg", none: "nonveg", any: "nonveg",
};

const dietSchema = z.string().transform((s, ctx) => {
  const d = DIET_ALIASES[s.toLowerCase().replace(/[^a-z]/g, "")];
  if (!d) {
    ctx.addIssue({ code: "custom", message: `Unknown diet "${s}". Use veg, jain, eggetarian or nonveg.` });
    return z.NEVER;
  }
  return d;
});

export type Cities = Map<string, { lat: number; lng: number }>;

/** The cities we deliver to are the ones with restaurants. A city without a known centre uses the average restaurant position. */
export async function loadCities(db: DB): Promise<Cities> {
  const rows = await db.select({
    city: restaurants.city, lat: sql<number>`avg(${restaurants.lat})::float8`, lng: sql<number>`avg(${restaurants.lng})::float8`,
  }).from(restaurants).groupBy(restaurants.city).orderBy(restaurants.city);
  return new Map(rows.map((r) => [r.city, CITY_CENTRES[r.city] ?? { lat: Number(r.lat), lng: Number(r.lng) }]));
}

/** Accepts other spellings ("bangalore") and longer forms ("Bengaluru, Karnataka"). */
function findCity(cities: Cities, input: string): string | null {
  const names = new Map([...cities.keys()].map((c) => [c.toLowerCase(), c]));
  for (const part of [input, ...input.split(/[,/()]/)]) {
    const p = part.trim().toLowerCase();
    const hit = names.get(p) ?? names.get((normalizeCity(p) ?? "").toLowerCase());
    if (hit) return hit;
  }
  return null;
}

const allergensSchema = z.union([z.string().max(300).transform((s) => [s]), z.array(z.string().max(100)).max(50)])
  .nullish().transform((v) => normalizeAllergens(v ?? []));

const DEFAULT_BUDGET = 500;

/** Profile input shared by sign-up, profile update and the eval token endpoint. */
export const profileInputSchema = (cities: Cities) => z.object({
  diet: dietSchema,
  allergens: allergensSchema,
  city: z.string().max(100).transform((s, ctx) => {
    const name = findCity(cities, s);
    if (!name) {
      ctx.addIssue({ code: "custom", message: `Twiggy does not deliver to "${s}". Cities: ${[...cities.keys()].join(", ")}.` });
      return z.NEVER;
    }
    return { name, centre: cities.get(name)! };
  }),
  budget: z.coerce.number().min(0).max(1_000_000).nullish().transform((n) => Math.round(n ?? 0) || DEFAULT_BUDGET),
  address: z.string().trim().min(3).max(300).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
});
export type ProfileInput = z.output<ReturnType<typeof profileInputSchema>>;

/** Fills address and coordinates: when no coordinates are given, the user is placed at the city centre. */
export function resolveProfile(p: ProfileInput) {
  const at = p.lat !== undefined && p.lng !== undefined ? { lat: p.lat, lng: p.lng } : p.city.centre;
  return {
    diet: p.diet, allergens: p.allergens, city: p.city.name, defaultBudget: p.budget,
    address: p.address ?? `${p.city.name} city centre`, lat: at.lat, lng: at.lng,
  };
}
