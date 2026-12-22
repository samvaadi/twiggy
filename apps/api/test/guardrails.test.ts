import { describe, expect, it } from "vitest";
import { normalizeAllergen, normalizeAllergens } from "../src/domain/allergens";
import { type Diet, checkDish, dietAllows, type VegType } from "../src/domain/guardrails";

describe("allergen normalisation", () => {
  it.each([
    ["peanuts", "peanut"], ["Groundnut", "peanut"], ["nuts", "tree_nut"], ["tree nuts", "tree_nut"], ["tree-nut", "tree_nut"],
    ["kaju", "tree_nut"], ["milk", "dairy"], ["Lactose", "dairy"], ["paneer", "dairy"], ["prawns", "shellfish"],
    ["seafood", "shellfish"], ["eggs", "egg"], ["soya", "soy"], ["wheat", "gluten"], ["peanut allergy", "peanut"],
  ])("%s -> %s", (input, expected) => expect(normalizeAllergen(input)).toBe(expected));

  it("keeps unknown terms and dedupes", () => {
    expect(normalizeAllergens(["Peanuts", "peanut", "Mushroom", " "])).toEqual(["mushroom", "peanut"]);
  });
});

describe("diet matrix", () => {
  const cases: Array<[Diet, VegType, boolean, boolean]> = [
    ["veg", "veg", false, true], ["veg", "veg", true, true], ["veg", "egg", false, false], ["veg", "nonveg", false, false],
    ["jain", "veg", true, true], ["jain", "veg", false, false], ["jain", "egg", false, false], ["jain", "nonveg", false, false],
    ["eggetarian", "veg", false, true], ["eggetarian", "egg", false, true], ["eggetarian", "nonveg", false, false],
    ["nonveg", "veg", false, true], ["nonveg", "egg", false, true], ["nonveg", "nonveg", false, true],
  ];
  it.each(cases)("%s diet, %s dish (jain=%s) -> allowed=%s", (diet, vegType, jainFriendly, allowed) => {
    expect(dietAllows(diet, { vegType, jainFriendly })).toBe(allowed);
  });
});

describe("checkDish", () => {
  const satay = { name: "Veg Satay Noodles", vegType: "veg" as const, jainFriendly: false, allergens: ["gluten"] };

  it("blocks an allergen implied by the dish name even when unlabelled", () => {
    const v = checkDish({ diet: "veg", allergens: ["peanuts"] }, satay);
    expect(v.map((x) => x.code)).toEqual(["ALLERGEN_VIOLATION"]);
  });

  it("blocks labelled allergens using user synonyms", () => {
    const v = checkDish({ diet: "nonveg", allergens: ["prawns"] }, { name: "Coastal Curry", vegType: "nonveg", jainFriendly: false, allergens: ["shellfish"] });
    expect(v[0]).toMatchObject({ code: "ALLERGEN_VIOLATION", allergens: ["shellfish"] });
  });

  it("reports diet and allergen violations together", () => {
    const v = checkDish({ diet: "veg", allergens: ["egg"] }, { name: "Egg Fried Rice", vegType: "egg", jainFriendly: false, allergens: ["egg", "soy"] });
    expect(v.map((x) => x.code).sort()).toEqual(["ALLERGEN_VIOLATION", "DIET_VIOLATION"]);
  });

  it("matches unknown free-text allergens against the dish name", () => {
    expect(checkDish({ diet: "veg", allergens: ["mushroom"] }, { name: "Mushroom Masala", vegType: "veg", jainFriendly: false, allergens: [] })).toHaveLength(1);
  });

  it("does not over-match canonical ids against unrelated names", () => {
    expect(checkDish({ diet: "veg", allergens: ["egg"] }, { name: "Eggplant Bharta", vegType: "veg", jainFriendly: false, allergens: [] })).toEqual([]);
  });

  it("allows safe dishes", () => {
    expect(checkDish({ diet: "jain", allergens: ["gluten"] }, { name: "Jain Dal", vegType: "veg", jainFriendly: true, allergens: [] })).toEqual([]);
  });
});
