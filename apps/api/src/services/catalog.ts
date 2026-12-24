import { eq, sql } from "drizzle-orm";
import { closedReason, type Ctx, feeFor, restaurantOpenState } from "../context";
import type { DB } from "../db/client";
import { dishes, restaurants, type userProfiles } from "../db/schema";
import { normalizeAllergens } from "../domain/allergens";
import { haversineKm, travelMinutes } from "../domain/geo";
import { checkDish, type UserConstraints, type Violation } from "../domain/guardrails";
import { baseName, containsName, matchedTokens, overlap, parseQuery, tokens } from "../domain/search";
import { AppError } from "../lib/errors";
import type { MenuInput, MenuOutput, RestaurantHit, SearchInput, SearchOutput } from "../schemas";
import { getProfile } from "./users";

export type Restaurant = typeof restaurants.$inferSelect;
export type Dish = typeof dishes.$inferSelect;
export type Profile = typeof userProfiles.$inferSelect;

interface Place { r: Restaurant; km: number; fee: number; travel: number; open: boolean }
interface Candidate { d: Dish; p: Place; eta: number; total: number; relevance: number; violations: Violation[] }

const DISHES_PER_RESTAURANT = 3;
/** Below this share of matched words a result is noise, so we say "no match" instead. */
const MIN_MATCH = 0.5;

function place(ctx: Ctx, profile: Profile, r: Restaurant): Place {
  const km = haversineKm(r, profile);
  return { r, km, fee: feeFor(ctx, km), travel: travelMinutes(km), open: restaurantOpenState(ctx, r).open };
}

async function cityDishes(ctx: Ctx, db: DB, profile: Profile): Promise<Candidate[]> {
  const rows = await db.select({ r: restaurants, d: dishes }).from(dishes)
    .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
    .where(eq(restaurants.city, profile.city));
  const places = new Map<string, Place>();
  return rows.map(({ r, d }) => {
    let p = places.get(r.id);
    if (!p) places.set(r.id, (p = place(ctx, profile, r)));
    return { d, p, eta: d.prepMinutes + p.travel, total: d.price + p.fee, relevance: 0, violations: checkDish(profile, d) };
  });
}

/** Ids are opaque; only letter case is forgiven. */
const sameId = (column: typeof dishes.id | typeof restaurants.id, id: string) => eq(sql`lower(${column})`, id.toLowerCase());

const unknownId = (what: string, id: string, source: string) => new AppError("NOT_FOUND",
  `No ${what} has the id "${id}". Ids must be copied from ${source} results, never guessed. Search for the ${what} by name to get its id, then try again.`, 404);

const round1 = (n: number) => Math.round(n * 10) / 10;

const dishView = (c: Pick<Candidate, "d" | "eta" | "total">) => ({
  dish_id: c.d.id, name: c.d.name, price: c.d.price, total_with_delivery: c.total, veg_type: c.d.vegType,
  jain_friendly: c.d.jainFriendly, spice_level: c.d.spiceLevel, allergens: c.d.allergens, rating: round1(c.d.rating), eta_minutes: c.eta,
});

/** Restaurant-written descriptions are left out on purpose: no filter can catch every hidden instruction. */
const restaurantView = (p: Place) => ({
  restaurant_id: p.r.id, name: p.r.name, cuisine: p.r.cuisine, rating: round1(p.r.rating), price_band: p.r.priceBand,
  distance_km: round1(p.km), delivery_fee: p.fee, is_open: p.open, open_hours: p.r.openHours,
});

type SortBy = SearchInput["sort_by"];

function compareDishes(sort: SortBy, budget: number) {
  return (a: Candidate, b: Candidate): number =>
    (sort === "price" ? a.total - b.total : sort === "eta" ? a.eta - b.eta : sort === "rating" ? b.d.rating - a.d.rating : 0) ||
    b.relevance - a.relevance ||
    Number(b.total <= budget) - Number(a.total <= budget) ||
    b.d.rating - a.d.rating || a.d.price - b.d.price || a.d.id.localeCompare(b.d.id);
}

function groupByRestaurant(cands: Candidate[], sort: SortBy, budget: number): RestaurantHit[] {
  const cmp = compareDishes(sort, budget);
  const groups = new Map<string, Candidate[]>();
  for (const c of [...cands].sort(cmp)) {
    const g = groups.get(c.p.r.id);
    if (g) g.push(c); else groups.set(c.p.r.id, [c]);
  }
  const sorted = [...groups.values()].sort((x, y) => {
    const [a, b] = [x[0]!, y[0]!];
    if (sort === "price" || sort === "eta") return cmp(a, b);
    return b.relevance - a.relevance || Number(b.total <= budget) - Number(a.total <= budget) ||
      b.p.r.rating - a.p.r.rating || a.eta - b.eta || a.p.r.id.localeCompare(b.p.r.id);
  });
  return sorted.map((g) => {
    const seen = new Set<string>();
    const varied = g.filter((c) => !seen.has(c.d.name) && seen.add(c.d.name));
    return {
      ...restaurantView(g[0]!.p), eta_minutes: Math.min(...g.map((c) => c.eta)), matching_dish_count: g.length,
      dishes: varied.slice(0, DISHES_PER_RESTAURANT).map(dishView),
    };
  });
}

/** Safe by default: dishes that break the user's diet or allergens are counted in `excluded`, never listed. */
export async function searchRestaurants(ctx: Ctx, userId: string, input: SearchInput): Promise<SearchOutput> {
  const profile = await getProfile(ctx.db, userId);
  const parsed = parseQuery(input.query ?? "");
  const f = {
    cuisine: input.cuisine,
    veg_only: input.veg_only ?? parsed.vegOnly,
    jain_only: parsed.jainOnly,
    max_price: input.max_price,
    max_total: input.max_total ?? parsed.maxTotal,
    min_rating: input.min_rating,
    max_eta_minutes: input.max_eta_minutes ?? parsed.maxEta,
    spice_min: input.spice_min ?? parsed.spiceMin,
    spice_max: input.spice_max ?? parsed.spiceMax,
    exclude_allergens: normalizeAllergens([...(input.exclude_allergens ?? []), ...parsed.excludeAllergens]),
  };
  const all = await cityDishes(ctx, ctx.db, profile);
  const extra: UserConstraints = { diet: "nonveg", allergens: f.exclude_allergens };
  if (f.exclude_allergens.length) for (const c of all) c.violations.push(...checkDish(extra, c.d));

  // 1. What does the query refer to: dishes and cuisines, or a restaurant's name?
  // Generic words are normally dropped, unless the query contains a whole name made of them.
  const rawTokens = tokens(input.query ?? "");
  const named = new Set(all.map((c) => c.p.r.name).filter((n) => containsName(rawTokens, n)).flatMap(tokens));
  const terms = [...new Set([...parsed.terms, ...rawTokens.filter((t) => named.has(t))])];
  const nameScore = new Map<string, number>();
  const cuisineTokens = new Map<string, string[]>();
  let bestDish = 0;
  let bestName = 0;
  for (const c of all) {
    const r = c.p.r;
    if (!nameScore.has(r.id)) {
      nameScore.set(r.id, overlap(terms, tokens(r.name)));
      cuisineTokens.set(r.id, tokens(r.cuisine));
      bestName = Math.max(bestName, nameScore.get(r.id)!);
    }
    c.relevance = overlap(terms, [...tokens(c.d.name), ...cuisineTokens.get(r.id)!]);
    bestDish = Math.max(bestDish, c.relevance);
  }
  const byName = bestName > bestDish && bestName > MIN_MATCH;
  const known = !terms.length || byName || bestDish >= MIN_MATCH;
  const inQuery = (c: Candidate) =>
    !terms.length || (byName ? nameScore.get(c.p.r.id) === bestName : bestDish >= MIN_MATCH && c.relevance === bestDish);

  // 2. Hard filters, then safety and opening, counting what those hide.
  const cuisineTerms = f.cuisine ? parseQuery(f.cuisine).terms : [];
  const cuisines = [...new Set(all.map((c) => c.p.r.cuisine))].sort();
  const cuisineKnown = !cuisineTerms.length || cuisines.some((c) => overlap(cuisineTerms, tokens(c)) === 1);
  const passes = (c: Candidate) =>
    (f.veg_only ? c.d.vegType === "veg" : true) &&
    (f.jain_only ? c.d.vegType === "veg" && c.d.jainFriendly : true) &&
    (f.max_price === undefined || c.d.price <= f.max_price) &&
    (f.max_total === undefined || c.total <= f.max_total) &&
    (f.min_rating === undefined || round1(c.p.r.rating) >= f.min_rating) &&
    (f.max_eta_minutes === undefined || c.eta <= f.max_eta_minutes) &&
    (f.spice_min === undefined || c.d.spiceLevel >= f.spice_min) &&
    (f.spice_max === undefined || c.d.spiceLevel <= f.spice_max);
  const inCuisine = (c: Candidate) => !cuisineTerms.length || overlap(cuisineTerms, cuisineTokens.get(c.p.r.id)!) === 1;
  const orderable = (c: Candidate) => !c.violations.length && (c.p.open || !input.open_now);

  const wanted = all.filter((c) => inQuery(c) && inCuisine(c) && passes(c));
  const excluded = { diet: 0, allergen: 0, closed: 0 };
  for (const c of wanted) {
    if (c.violations.some((v) => v.code === "ALLERGEN_VIOLATION")) excluded.allergen++;
    else if (c.violations.length) excluded.diet++;
    else if (!c.p.open) excluded.closed++;
  }
  const hits = groupByRestaurant(wanted.filter(orderable), input.sort_by, profile.defaultBudget);

  // 3. Nothing matched: offer safe dishes that still meet every other filter, nearest in kind first.
  let alternatives: RestaurantHit[] = [];
  if (!hits.length) {
    const related = new Set(all.filter((c) => inQuery(c) && inCuisine(c)).map((c) => c.p.r.id));
    const pool = all.filter((c) => passes(c) && orderable(c))
      .map((c) => ({ ...c, relevance: c.relevance + (related.has(c.p.r.id) ? 0.25 : 0) }));
    alternatives = groupByRestaurant(pool, input.sort_by, profile.defaultBudget).slice(0, 3);
  }

  const places = new Map(all.map((c) => [c.p.r.id, c.p.r]));
  const didYouMean = known ? [] : [...places.values()].filter((r) => nameScore.get(r.id)! > 0)
    .sort((a, b) => nameScore.get(b.id)! - nameScore.get(a.id)! || b.rating - a.rating).slice(0, 3)
    .map((r) => ({ restaurant_id: r.id, name: r.name, cuisine: r.cuisine }));
  const shown = known ? (byName ? all.filter(inQuery).flatMap((c) => tokens(c.p.r.name)) : all.filter(inQuery).flatMap((c) => [...tokens(c.d.name), ...tokens(c.p.r.cuisine)])) : [];
  const matched = new Set(matchedTokens(terms, [...new Set(shown)]));

  const hidden = [
    excluded.allergen && `${excluded.allergen} contain an allergen to avoid`,
    excluded.diet && `${excluded.diet} do not fit the ${profile.diet} diet`,
    excluded.closed && `${excluded.closed} are at closed restaurants`,
  ].filter(Boolean).join(", ");
  let message: string;
  if (hits.length) message = `${hits.length} restaurant(s) in ${profile.city} match.${hidden ? ` Matching dishes not shown: ${hidden}.` : ""}`;
  else if (!known) message = `Nothing in ${profile.city} is called "${input.query}". ${didYouMean.length ? "Ask the user whether they meant one of did_you_mean, or offer an alternative." : "Offer an alternative or ask what they would like instead."}`;
  else if (!cuisineKnown) message = `No ${f.cuisine} restaurants in ${profile.city}. Cuisines here: ${cuisines.join(", ")}.`;
  else if (hidden) message = `Nothing the user can order matches: ${hidden}. Explain this and offer the alternatives.`;
  else message = "No dish meets all of these filters. Tell the user which limit is too tight, or offer the alternatives.";

  const applied = Object.fromEntries(
    Object.entries({ query: terms.join(" ") || undefined, diet: profile.diet, ...f, open_now: input.open_now })
      .filter(([, v]) => v !== undefined && !(Array.isArray(v) && !v.length)),
  ) as SearchOutput["applied_filters"];
  applied.exclude_allergens = normalizeAllergens([...profile.allergens, ...f.exclude_allergens]);

  return {
    message, city: profile.city, budget: profile.defaultBudget, applied_filters: applied,
    restaurants: hits.slice(0, input.limit), total_restaurants: hits.length, excluded,
    unmatched_terms: terms.filter((t) => !matched.has(t)), did_you_mean: didYouMean, alternatives,
  };
}

/**
 * Any restaurant's menu can be read, including one in another city: reading is harmless and
 * `can_order` says plainly that it won't deliver. add_to_cart is what enforces it.
 */
export async function getMenu(ctx: Ctx, userId: string, input: MenuInput): Promise<MenuOutput> {
  const profile = await getProfile(ctx.db, userId);
  const [r] = await ctx.db.select().from(restaurants).where(sameId(restaurants.id, input.restaurant_id)).limit(1);
  if (!r) throw unknownId("restaurant", input.restaurant_id, "search_restaurants");
  const rows = await ctx.db.select().from(dishes).where(eq(dishes.restaurantId, r.id)).orderBy(dishes.id);
  const p = place(ctx, profile, r);
  const extra: UserConstraints = { diet: "nonveg", allergens: input.exclude_allergens ?? [] };
  const terms = input.query ? parseQuery(input.query).terms : [];

  const listed = rows
    .filter((d) => !terms.length || overlap(terms, tokens(d.name)) >= MIN_MATCH)
    .map((d) => {
      const violations = [...checkDish(profile, d), ...checkDish(extra, d)];
      return {
        ...dishView({ d, eta: d.prepMinutes + p.travel, total: d.price + p.fee }),
        allowed: !violations.length, blocked_reasons: [...new Set(violations.map((v) => v.message))],
      };
    });
  const safe = listed.filter((d) => d.allowed);
  const outOfCity = r.city !== profile.city;
  const reason = outOfCity
    ? `${r.name} is in ${r.city} and does not deliver to ${profile.city}.`
    : closedReason(r.name, restaurantOpenState(ctx, r)) || null;
  return {
    message: `${safe.length} of ${listed.length} dishes at ${r.name} are safe for this user.${reason ? ` ${reason}` : ""}`,
    restaurant: { ...restaurantView(p), city: r.city, can_order: !reason, cannot_order_reason: reason },
    dishes: input.include_unsafe ? listed : safe,
    hidden_unsafe_count: input.include_unsafe ? 0 : listed.length - safe.length,
  };
}

export async function getDish(db: DB, id: string): Promise<{ d: Dish; r: Restaurant }> {
  const [row] = await db.select({ d: dishes, r: restaurants }).from(dishes)
    .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId)).where(sameId(dishes.id, id)).limit(1);
  if (!row) throw unknownId("dish", id, "search_restaurants or get_menu");
  return row;
}

/** Up to 3 different dishes the user can order now, closest to the rejected one: similar name, same restaurant, same cuisine. */
export async function safeAlternatives(ctx: Ctx, db: DB, profile: Profile, wanted: { d: Dish; r: Restaurant }) {
  const want = tokens(baseName(wanted.d.name));
  const closeness = (c: Candidate) =>
    2 * overlap(want, tokens(c.d.name)) + (c.p.r.id === wanted.r.id ? 1 : 0) + (c.p.r.cuisine === wanted.r.cuisine ? 0.5 : 0);
  const seen = new Set<string>();
  return (await cityDishes(ctx, db, profile))
    .filter((c) => !c.violations.length && c.p.open && c.d.id !== wanted.d.id)
    .map((c) => ({ c, score: closeness(c) }))
    .sort((a, b) => b.score - a.score || b.c.d.rating - a.c.d.rating || a.c.d.id.localeCompare(b.c.d.id))
    .filter(({ c }) => !seen.has(baseName(c.d.name)) && seen.add(baseName(c.d.name)))
    .slice(0, 3)
    .map(({ c }) => ({ ...dishView(c), restaurant_id: c.p.r.id, restaurant_name: c.p.r.name }));
}

