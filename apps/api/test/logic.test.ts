import { describe, expect, it } from "vitest";
import { dueStages, schedule } from "../src/domain/lifecycle";
import { deliveryFee } from "../src/domain/pricing";
import { overlap, parseQuery, tokenMatches, tokens } from "../src/domain/search";

describe("delivery fee", () => {
  it.each([[0, 30], [3, 30], [3.1, 31], [5, 46], [9.25, 80], [40, 80]])("%s km -> ₹%s", (km, fee) => expect(deliveryFee(km)).toBe(fee));
});

describe("lifecycle", () => {
  const placedAt = new Date(0);
  const stages = schedule({ placedAt, prepMinutes: 15, etaMinutes: 35 }, 5);
  const due = (status: Parameters<typeof dueStages>[0], sec: number) => dueStages(status, stages, new Date(sec * 1000)).map((s) => s.status);
  it("moves through every stage at the scaled time", () => {
    expect(due("PLACED", 4)).toEqual([]);
    expect(due("PLACED", 5)).toEqual(["ACCEPTED"]);
    expect(due("ACCEPTED", 10)).toEqual(["PREPARING"]);
    expect(due("PREPARING", 75)).toEqual(["OUT_FOR_DELIVERY"]);
    expect(due("OUT_FOR_DELIVERY", 175)).toEqual(["DELIVERED"]);
  });
  it("catches up on several stages at once after a restart", () => {
    expect(due("PLACED", 9999)).toEqual(["ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]);
  });
  it("never advances finished orders or goes backwards", () => {
    expect(due("CANCELLED", 9999)).toEqual([]);
    expect(due("DELIVERED", 9999)).toEqual([]);
    expect(due("OUT_FOR_DELIVERY", 5)).toEqual([]);
  });
  it("stages are always in increasing order, even with a very short prep time", () => {
    const t = schedule({ placedAt, prepMinutes: 0, etaMinutes: 1 }, 1).map((s) => s.at.getTime());
    expect(t).toEqual([...new Set(t)].sort((a, b) => a - b));
  });
});

describe("search text", () => {
  it.each([["biryanis", "biryani"], ["panner", "paneer"], ["biriyani", "biryani"], ["chiken", "chicken"]])("%s matches %s", (q, t) => {
    expect(overlap(tokens(q), tokens(t))).toBe(1);
  });
  it.each([["curry", "curd"], ["7", "77"], ["butter", "bhature"], ["egg", "veg"]])("%s does not match %s", (q, t) => {
    expect(tokenMatches(q, t)).toBe(false);
  });
  it("turns the headline request into filters", () => {
    expect(parseQuery("order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian")).toEqual({
      terms: [], excludeAllergens: ["peanut"], maxTotal: 300, maxEta: 30, spiceMin: 3, vegOnly: true,
    });
  });
  it("handles negation without inverting it", () => {
    expect(parseQuery("non-veg biryani")).toEqual({ terms: ["biryani"], excludeAllergens: [] });
    expect(parseQuery("not too spicy noodles")).toMatchObject({ terms: ["noodle"], spiceMax: 2 });
    expect(parseQuery("not too spicy noodles").spiceMin).toBeUndefined();
    expect(parseQuery("jain food, gluten free")).toMatchObject({ terms: [], jainOnly: true, excludeAllergens: ["gluten"] });
  });
  it("keeps restaurant names searchable", () => expect(parseQuery("Spice House 7").terms).toEqual(["spice", "house", "7"]));
});
