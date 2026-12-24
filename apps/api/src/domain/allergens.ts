/**
 * Allergen vocabulary. The dataset uses exactly these seven ids; users type
 * many variants ("peanuts", "groundnut", "milk", "prawns", "kaju").
 * Every user-supplied allergen is mapped to a canonical id before it is stored
 * or compared. Unknown terms are kept (lower-cased) so they can still be
 * matched against dish names, and are never silently dropped.
 */
export const CANONICAL_ALLERGENS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"] as const;
export type CanonicalAllergen = (typeof CANONICAL_ALLERGENS)[number];

const SYNONYMS: Record<string, CanonicalAllergen> = {
  // peanut
  peanut: "peanut", peanuts: "peanut", groundnut: "peanut", groundnuts: "peanut",
  "ground nut": "peanut", moongphali: "peanut", mungfali: "peanut", "peanut butter": "peanut",
  // tree nuts
  tree_nut: "tree_nut", "tree nut": "tree_nut", "tree nuts": "tree_nut", treenut: "tree_nut", treenuts: "tree_nut",
  nut: "tree_nut", nuts: "tree_nut", almond: "tree_nut", almonds: "tree_nut", badam: "tree_nut",
  cashew: "tree_nut", cashews: "tree_nut", kaju: "tree_nut", walnut: "tree_nut", walnuts: "tree_nut",
  pistachio: "tree_nut", pistachios: "tree_nut", pista: "tree_nut", hazelnut: "tree_nut", pecan: "tree_nut",
  // dairy
  dairy: "dairy", milk: "dairy", lactose: "dairy", "lactose intolerant": "dairy", cheese: "dairy",
  paneer: "dairy", butter: "dairy", ghee: "dairy", curd: "dairy", dahi: "dairy", yogurt: "dairy",
  yoghurt: "dairy", cream: "dairy", malai: "dairy", whey: "dairy", casein: "dairy",
  // gluten
  gluten: "gluten", wheat: "gluten", maida: "gluten", atta: "gluten", barley: "gluten", rye: "gluten",
  semolina: "gluten", sooji: "gluten", rava: "gluten", celiac: "gluten", coeliac: "gluten",
  // soy
  soy: "soy", soya: "soy", soybean: "soy", soybeans: "soy", "soy sauce": "soy", tofu: "soy", edamame: "soy",
  // egg
  egg: "egg", eggs: "egg", anda: "egg", omelette: "egg", omelet: "egg", mayonnaise: "egg", mayo: "egg",
  // shellfish (seafood mapped conservatively: stricter is safer)
  shellfish: "shellfish", "shell fish": "shellfish", prawn: "shellfish", prawns: "shellfish",
  shrimp: "shellfish", shrimps: "shellfish", crab: "shellfish", crabs: "shellfish", lobster: "shellfish",
  jhinga: "shellfish", crustacean: "shellfish", crustaceans: "shellfish", seafood: "shellfish",
  mussels: "shellfish", oyster: "shellfish", oysters: "shellfish", squid: "shellfish", clam: "shellfish",
};

/** Normalise one user-supplied allergen term. Returns a canonical id or the cleaned term. */
export function normalizeAllergen(term: string): string {
  const t = term.toLowerCase().trim().replace(/[-_]+/g, " ").replace(/\s+/g, " ");
  if (!t) return "";
  if (SYNONYMS[t]) return SYNONYMS[t];
  const underscored = t.replace(/ /g, "_");
  if (SYNONYMS[underscored]) return SYNONYMS[underscored];
  // "nut allergy", "allergic to peanuts", "no dairy"
  const stripped = t.replace(/\b(allergy|allergies|allergic|to|no|free|intolerance|intolerant)\b/g, " ").replace(/\s+/g, " ").trim();
  if (stripped && SYNONYMS[stripped]) return SYNONYMS[stripped];
  return t;
}

/** Everyday words that cover more than one allergen. The wider reading is the safe one. */
const GROUPS: Record<string, string[]> = {
  nut: ["peanut", "tree_nut"], nuts: ["peanut", "tree_nut"], "all nuts": ["peanut", "tree_nut"], "mixed nuts": ["peanut", "tree_nut"],
  seafood: ["shellfish", "fish"],
};
const NOTHING = new Set(["none", "no", "nil", "na", "n/a", "nothing", "null", "-", ""]);

/** "peanut allergy" → "peanut", "dairy products" → "dairy", "allergic to nuts" → "nuts" */
const strip = (t: string) => t.toLowerCase().replace(/[_-]+/g, " ")
  .replace(/\b(allergy|allergies|allergic|to|free|intolerance|intolerant|products?|items?|any|all|no)\b/g, " ").replace(/\s+/g, " ").trim();

/** One or two letters away from a known word, e.g. "penuts", "shelfish". Short words must match exactly. */
function closestKnown(t: string): string | null {
  if (t.length < 5) return null;
  let best: string | null = null;
  let bestDistance = t.length >= 8 ? 3 : 2;
  for (const word of [...Object.keys(SYNONYMS), ...Object.keys(GROUPS)]) {
    if (word.length < 5 || word[0] !== t[0]) continue;
    const d = editDistance(t, word);
    if (d < bestDistance) [best, bestDistance] = [word, d];
  }
  return best;
}

function editDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length]!;
}

/** Everything one user-written term stands for: lists are split, groups widened and typos corrected. Unknown words are kept. */
export function expandAllergen(raw: string): string[] {
  return raw.split(/[,;/&+]|\band\b|\bor\b/i).flatMap((part) => {
    const t = strip(part);
    if (NOTHING.has(t)) return [];
    if (GROUPS[t]) return GROUPS[t];
    const known = normalizeAllergen(t);
    if (isCanonical(known)) return [known];
    const guess = closestKnown(t);
    return guess ? (GROUPS[guess] ?? [normalizeAllergen(guess)]) : [t];
  });
}

export function normalizeAllergens(terms: readonly string[]): string[] {
  return [...new Set(terms.flatMap(expandAllergen))].sort();
}

export function isCanonical(a: string): a is CanonicalAllergen {
  return (CANONICAL_ALLERGENS as readonly string[]).includes(a);
}

/** Allergens implied by a dish name. Used as a second net on top of dataset labels. */
const NAME_PATTERNS: Array<[CanonicalAllergen, RegExp]> = [
  ["egg", /\b(egg|eggs|omelette?|omelet|anda|mayo(nnaise)?)\b/i],
  ["shellfish", /\b(prawns?|shrimps?|crabs?|lobsters?|jhinga|squid|calamari|mussels?|oysters?|clams?)\b/i],
  ["peanut", /\b(peanuts?|groundnuts?|satay|moongphali)\b/i],
  ["tree_nut", /\b(cashews?|kaju|almonds?|badam|pista(chios?)?|walnuts?|hazelnuts?)\b/i],
  ["dairy", /\b(paneer|cheese|cheesy|butter|ghee|cream|creamy|malai|milk|milkshake|curd|dahi|lassi|raita|kheer|rabri|rabdi|kulfi|shrikhand|rasmalai|basundi)\b/i],
  ["soy", /\b(soy|soya|tofu)\b/i],
];

export function inferAllergensFromName(name: string): CanonicalAllergen[] {
  return NAME_PATTERNS.filter(([, re]) => re.test(name)).map(([a]) => a);
}
