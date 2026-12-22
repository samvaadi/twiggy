import { z } from "zod";
import { normalizeAllergens } from "../domain/allergens";
import { CITY_CENTRES, normalizeCity } from "../domain/geo";
import type { Diet } from "../domain/guardrails";

const DIET_ALIASES: Record<string, Diet> = {
  veg: "veg", vegetarian: "veg", pure_veg: "veg", "pure veg": "veg",
  jain: "jain",
  eggetarian: "eggetarian", egg: "eggetarian", ovo: "eggetarian", "ovo-vegetarian": "eggetarian",
  nonveg: "nonveg", "non-veg": "nonveg", non_veg: "nonveg", "non veg": "nonveg", "non-vegetarian": "nonveg", omnivore: "nonveg",
};

export const dietSchema = z
  .string()
  .transform((s, ctx) => {
    const d = DIET_ALIASES[s.trim().toLowerCase()];
    if (!d) {
      ctx.addIssue({ code: "custom", message: `Unknown diet "${s}". Use veg, jain, eggetarian or nonveg.` });
      return z.NEVER;
    }
    return d;
  });

export const citySchema = z.string().transform((s, ctx) => {
  const c = normalizeCity(s);
  if (!c) {
    ctx.addIssue({ code: "custom", message: `Twiggy does not deliver to "${s}". Cities: ${Object.keys(CITY_CENTRES).join(", ")}.` });
    return z.NEVER;
  }
  return c;
});

export const allergensSchema = z.array(z.string().max(60)).max(30).default([]).transform(normalizeAllergens);

/** Profile input shared by sign-up, profile update and the eval token endpoint. */
export const profileInputSchema = z.object({
  diet: dietSchema,
  allergens: allergensSchema,
  city: citySchema,
  budget: z.coerce.number().int().positive().max(100_000).default(500),
  address: z.string().trim().min(3).max(300).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
});
export type ProfileInput = z.output<typeof profileInputSchema>;

/** Fills address and coordinates: when no coordinates are given, the user is placed at the city centre. */
export function resolveProfile(p: ProfileInput) {
  const centre = CITY_CENTRES[p.city]!;
  const hasCoords = p.lat !== undefined && p.lng !== undefined;
  return {
    diet: p.diet,
    allergens: p.allergens,
    city: p.city,
    defaultBudget: p.budget,
    address: p.address ?? `${p.city} city centre`,
    lat: hasCoords ? p.lat! : centre.lat,
    lng: hasCoords ? p.lng! : centre.lng,
  };
}
