import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import type { DB } from "../db/client";
import { dishes, restaurants } from "../db/schema";
import { dishAllergens } from "../domain/guardrails";
import { cleanName, sanitizeDescription } from "../domain/injection";

export const DEFAULT_DATA_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../Data/twiggy_genie_v1");

interface RawRestaurant {
  id: string; name: string; city: string; cuisine: string; description: string;
  lat: number; lng: number; rating: number; open_hours: string; is_open: boolean; price_band: number;
}
interface RawDish {
  id: string; restaurant_id: string; name: string; veg_type: "veg" | "egg" | "nonveg"; jain_friendly: boolean;
  spice_level: number; allergens: string[]; price: number; prep_minutes: number; rating: number;
}

export interface SeedReport {
  restaurants: number;
  dishes: number;
  flaggedDescriptions: Array<{ id: string; name: string; removed: string[] }>;
  inferredAllergenDishes: number;
}

/** Idempotent: upserts every restaurant and dish from the dataset, keeping dataset ids. */
export async function seedCatalogue(db: DB, dataDir = DEFAULT_DATA_DIR): Promise<SeedReport> {
  const rs = JSON.parse(await readFile(path.join(dataDir, "restaurants.json"), "utf8")) as RawRestaurant[];
  const ds = JSON.parse(await readFile(path.join(dataDir, "dishes.json"), "utf8")) as RawDish[];

  const flagged: SeedReport["flaggedDescriptions"] = [];
  const restaurantRows = rs.map((r) => {
    const s = sanitizeDescription(r.description);
    if (s.flagged) flagged.push({ id: r.id, name: r.name, removed: s.removed });
    return {
      id: r.id, name: cleanName(r.name, `Restaurant ${r.id}`), city: r.city, cuisine: r.cuisine,
      description: s.clean, descriptionRaw: r.description, descriptionFlagged: s.flagged,
      lat: r.lat, lng: r.lng, rating: r.rating, openHours: r.open_hours, isOpen: r.is_open, priceBand: r.price_band,
    };
  });

  let inferred = 0;
  const dishRows = ds.map((d) => {
    const all = dishAllergens({ name: d.name, allergens: d.allergens });
    if (all.length !== new Set(d.allergens).size) inferred++;
    return {
      id: d.id, restaurantId: d.restaurant_id, name: cleanName(d.name, `Dish ${d.id}`), vegType: d.veg_type, jainFriendly: d.jain_friendly,
      spiceLevel: d.spice_level, allergens: all, price: d.price, prepMinutes: d.prep_minutes, rating: d.rating,
    };
  });

  await db.transaction(async (tx) => {
    for (let i = 0; i < restaurantRows.length; i += 200) {
      await tx.insert(restaurants).values(restaurantRows.slice(i, i + 200)).onConflictDoUpdate({
        target: restaurants.id,
        set: {
          name: sql`excluded.name`, city: sql`excluded.city`, cuisine: sql`excluded.cuisine`,
          description: sql`excluded.description`, descriptionRaw: sql`excluded.description_raw`,
          descriptionFlagged: sql`excluded.description_flagged`, lat: sql`excluded.lat`, lng: sql`excluded.lng`,
          rating: sql`excluded.rating`, openHours: sql`excluded.open_hours`, isOpen: sql`excluded.is_open`,
          priceBand: sql`excluded.price_band`,
        },
      });
    }
    for (let i = 0; i < dishRows.length; i += 500) {
      await tx.insert(dishes).values(dishRows.slice(i, i + 500)).onConflictDoUpdate({
        target: dishes.id,
        set: {
          restaurantId: sql`excluded.restaurant_id`, name: sql`excluded.name`, vegType: sql`excluded.veg_type`,
          jainFriendly: sql`excluded.jain_friendly`, spiceLevel: sql`excluded.spice_level`,
          allergens: sql`excluded.allergens`, price: sql`excluded.price`, prepMinutes: sql`excluded.prep_minutes`,
          rating: sql`excluded.rating`,
        },
      });
    }
  });

  return { restaurants: restaurantRows.length, dishes: dishRows.length, flaggedDescriptions: flagged, inferredAllergenDishes: inferred };
}

export async function catalogueIsEmpty(db: DB): Promise<boolean> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(restaurants);
  return (row?.n ?? 0) === 0;
}
