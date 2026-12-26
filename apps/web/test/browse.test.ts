import { describe, expect, it } from "vitest";
import { browse, type Dish, etaRange, NO_FILTERS, type Place } from "../lib/browse";

const dish = (name: string, price: number, eta_minutes: number, spice_level = 2, rating = 4): Dish => ({
  dish_id: name, name, price, total_with_delivery: price, veg_type: "veg", jain_friendly: false, spice_level, allergens: [], rating, eta_minutes, allowed: true, blocked_reasons: [],
});
const place = (name: string, cuisine: string, rating: number, dishes: Dish[]): Place => ({ id: name, name, cuisine, rating, distanceKm: 2, dishes, hidden: 0 });
const places = [
  place("Slow Bowl", "Chinese", 4.8, [dish("Noodles", 120, 50, 4), dish("Soup", 90, 45, 1)]),
  place("Dosa Point", "South Indian", 4.1, [dish("Masala Dosa", 150, 28, 3), dish("Thali", 260, 35, 2)]),
];
const names = (f: Partial<typeof NO_FILTERS>) => browse(places, { ...NO_FILTERS, ...f }).map((p) => [p.name, ...p.dishes.map((d) => d.name)]);

describe("the menu tab", () => {
  it("puts the fastest first by default, and can sort by price or rating", () => {
    expect(names({})).toEqual([["Dosa Point", "Masala Dosa", "Thali"], ["Slow Bowl", "Soup", "Noodles"]]);
    expect(names({ sort: "cheapest" })[0]).toEqual(["Slow Bowl", "Soup", "Noodles"]);
    expect(names({ sort: "rated" })[0]![0]).toBe("Slow Bowl");
  });

  it("finds dishes by name, restaurant or cuisine", () => {
    expect(names({ text: "DOSA masala" })).toEqual([["Dosa Point", "Masala Dosa"]]);
    expect(names({ text: "slow" })).toEqual([["Slow Bowl", "Soup", "Noodles"]]);
    expect(names({ text: "pizza" })).toEqual([]);
    // A name such as Dosa Point does not put its other dishes above real dosas.
    const misleading = [place("Dosa Hut", "Chinese", 5, [dish("Momos", 50, 10)]), ...places];
    expect(browse(misleading, { ...NO_FILTERS, text: "dosa" }).map((p) => p.dishes.map((d) => d.name))).toEqual([["Masala Dosa"], ["Momos"]]);
  });

  it("combines filters and drops restaurants with nothing left", () => {
    expect(names({ quick: true })).toEqual([["Dosa Point", "Masala Dosa"]]);
    expect(names({ cheap: true, spicy: true })).toEqual([["Dosa Point", "Masala Dosa"], ["Slow Bowl", "Noodles"]]);
    expect(names({ cuisine: "Chinese", mild: true })).toEqual([["Slow Bowl", "Soup"]]);
  });

  it("shows one time or a range", () => {
    expect(etaRange(places[0]!.dishes)).toBe("45–50 min");
    expect(etaRange([dish("x", 1, 30)])).toBe("30 min");
  });
});
