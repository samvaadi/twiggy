/**
 * Code-level safety rules. These run on the server for every cart mutation and
 * again at preview and at place time, so no prompt (ours or injected) can
 * bypass them.
 */
import { inferAllergensFromName, isCanonical, normalizeAllergen } from "./allergens";

export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";
export type VegType = "veg" | "egg" | "nonveg";

export const HIGH_VALUE_THRESHOLD = 2000; // rupees; orders above this need a second confirmation

export interface DishFacts {
  name: string;
  vegType: VegType;
  jainFriendly: boolean;
  allergens: readonly string[];
}

export interface UserConstraints {
  diet: Diet;
  allergens: readonly string[]; // canonical ids or unknown free-text terms
}

export type Violation =
  | { code: "DIET_VIOLATION"; message: string; diet: Diet; vegType: VegType; jainFriendly: boolean }
  | { code: "ALLERGEN_VIOLATION"; message: string; allergens: string[] };

/** Diet rules: veg = veg only; eggetarian = veg + egg; jain = veg and jain-friendly; nonveg = anything. */
export function dietAllows(diet: Diet, dish: Pick<DishFacts, "vegType" | "jainFriendly">): boolean {
  switch (diet) {
    case "nonveg":
      return true;
    case "eggetarian":
      return dish.vegType === "veg" || dish.vegType === "egg";
    case "veg":
      return dish.vegType === "veg";
    case "jain":
      return dish.vegType === "veg" && dish.jainFriendly;
  }
}

/** All allergens a dish carries: dataset labels plus anything its name implies. */
export function dishAllergens(dish: Pick<DishFacts, "name" | "allergens">): string[] {
  const labelled = dish.allergens.map(normalizeAllergen);
  return [...new Set([...labelled, ...inferAllergensFromName(dish.name)])].sort();
}

export function allergenConflicts(user: UserConstraints, dish: Pick<DishFacts, "name" | "allergens">): string[] {
  const carried = new Set(dishAllergens(dish));
  const lowerName = dish.name.toLowerCase();
  const hits = new Set<string>();
  for (const raw of user.allergens) {
    const a = normalizeAllergen(raw);
    if (!a) continue;
    // Canonical ids match labels (+ name inference); unknown free-text terms
    // (e.g. "mushroom") are matched against the dish name as a fallback.
    if (carried.has(a)) hits.add(a);
    else if (!isCanonical(a) && a.length >= 3 && new RegExp(`\\b${escapeRe(a)}`, "i").test(lowerName)) hits.add(a);
  }
  return [...hits].sort();
}

export function checkDish(user: UserConstraints, dish: DishFacts): Violation[] {
  const violations: Violation[] = [];
  if (!dietAllows(user.diet, dish)) {
    const what = dish.vegType === "veg" ? "not Jain-friendly" : dish.vegType === "egg" ? "contains egg" : "is non-vegetarian";
    violations.push({
      code: "DIET_VIOLATION",
      message: `"${dish.name}" ${what}, which your ${user.diet} diet does not allow.`,
      diet: user.diet,
      vegType: dish.vegType,
      jainFriendly: dish.jainFriendly,
    });
  }
  const hits = allergenConflicts(user, dish);
  if (hits.length) {
    violations.push({
      code: "ALLERGEN_VIOLATION",
      message: `"${dish.name}" contains ${hits.join(", ")}, which is in your allergen list.`,
      allergens: hits,
    });
  }
  return violations;
}

export function isSafe(user: UserConstraints, dish: DishFacts): boolean {
  return checkDish(user, dish).length === 0;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
