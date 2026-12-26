import { describe, expect, it } from "vitest";
import type { SearchOutput } from "../../api/src/schemas";
import { tokens } from "../../api/src/domain/search";
import { NamedDishes } from "../lib/genie/named";
import { asksFor, readTurn } from "../lib/genie/policy";

/** Invented places. The fake search returns the dishes that share the most words with the query, like the API. */
const PLACES: Record<string, string[]> = {
  Alpha: ["Lentil Soup", "Garlic Bread", "Cheese Burger", "Fish and Chips"],
  Beta: ["Lentil Soup", "Onion Rings"],
  Gamma: ["Mint Water", "Cheese Burger", "Onion Rings", "Greek Salad"],
};
const id = (place: string, dish: string) => `${place}:${dish}`;
const dish = (place: string, name: string) => ({ dish_id: id(place, name), name, price: 100 });
async function search(query: string): Promise<SearchOutput> {
  const score = (name: string) => tokens(query).filter((t) => tokens(name).includes(t)).length;
  const best = Math.max(...Object.values(PLACES).flat().map(score));
  const restaurants = best < tokens(query).length / 2 || !best ? [] : Object.entries(PLACES)
    .map(([p, names]) => ({ restaurant_id: p, name: `${p} Kitchen`, cuisine: "Mixed", dishes: names.filter((n) => score(n) === best).map((n) => dish(p, n)) })).filter((r) => r.dishes.length);
  return { restaurants } as unknown as SearchOutput;
}
async function after(text: string, queries: string[], { earlier, cartAt }: { earlier?: string; cartAt?: string } = {}) {
  const named = new NamedDishes(text, earlier, cartAt);
  for (const q of queries) if (named.isWanted(q)) await named.searchedFor(q, await search(q), search);
  return named;
}
type Plan = { one_restaurant_for_all: Array<{ restaurant_id: string; dishes: Array<{ dish_id: string }> }>; closest?: Array<{ restaurant_id: string; does_not_have: string[] }> } | null;
const cart = (place: string, ...names: string[]) => ({ restaurant: { restaurant_id: place, name: place }, items: names.map((n) => dish(place, n)) }) as never;
const all = (n: NamedDishes) => (n.plan() as Plan)?.one_restaurant_for_all.map((r) => r.restaurant_id);

describe("dishes the user named", () => {
  it("finds one place for all, whether they were searched one by one, together, or only in part", async () => {
    const text = "one lentil soup, and two orders of garlic bread please";
    for (const queries of [["lentil soup", "garlic bread"], ["lentil soup garlic bread"], ["lentil soup"]]) expect(all(await after(text, queries))).toEqual(["Alpha"]);
  });

  it("knows what is missing from a cart, and asks for each dish only once", async () => {
    const n = await after("lentil soup and garlic bread", ["lentil soup"]);
    const partial = cart("Alpha", "Lentil Soup");
    expect(n.stillToAdd(partial).map((d) => d.name)).toEqual(["Garlic Bread"]);
    expect([n.mustAdd(partial), n.mustAdd(partial)]).toEqual([true, false]);
    expect(n.notIncluded(partial)).toEqual(["garlic bread"]);
    expect(n.notIncluded(cart("Alpha", "Lentil Soup", "Garlic Bread"))).toEqual([]);
  });

  it("says what no place has together, and what nobody sells", async () => {
    const n = await after("garlic bread and onion rings", ["garlic bread", "onion rings"]);
    expect(all(n)).toEqual([]);
    expect((n.plan() as Plan)!.closest![0]!.does_not_have).toHaveLength(1);
    const none = await after("lentil soup and a truffle omelette", ["lentil soup", "truffle omelette"]);
    expect(none.notIncluded(cart("Beta", "Lentil Soup"))).toEqual(["truffle omelette"]);
  });

  it("does not count a different dish as the named one", async () => {
    const n = await after("a cheese burger and a hot lentil salad", ["cheese burger", "hot lentil salad"]);
    expect(n.notIncluded(cart("Gamma", "Cheese Burger", "Greek Salad"))).toEqual(["hot lentil salad"]);
    const one = await after("a lentil pancake", ["lentil pancake"]);
    expect(one.onlySimilar("lentil pancake", await search("lentil pancake"))).toBe(true);
    expect(one.onlySimilar("lentil soup", await search("lentil soup"))).toBe(false);
  });

  it("turns down a dish from another place once, when one place has everything", async () => {
    const n = await after("lentil soup and garlic bread", ["lentil soup", "garlic bread"]);
    expect(n.elsewhere(id("Alpha", "Lentil Soup"))).toBeNull();
    expect(n.elsewhere(id("Beta", "Lentil Soup"))).toContain("Alpha");
    expect(n.elsewhere(id("Beta", "Lentil Soup"))).toBeNull();
    const chosen = await after("lentil soup and garlic bread from Beta Kitchen", ["lentil soup", "garlic bread"]);
    expect(chosen.elsewhere(id("Beta", "Lentil Soup"))).toBeNull();
  });

  it.each([
    ["one dish", "a lentil soup for me and my friend", ["lentil soup"]],
    ["a dish with 'and' in its name", "fish and chips please", ["fish and chips"]],
    ["a choice", "lentil soup or garlic bread", ["lentil soup"]],
    ["something not wanted", "a lentil soup, no garlic bread", ["lentil soup"]],
    ["a cuisine", "greek food, and a cheese burger", ["cheese burger"]],
    ["only tastes", "something hot and sour", ["hot"]],
    ["the model's own idea", "something nice", ["lentil soup", "garlic bread"]],
    ["a second try by the model", "a lentil pancake", ["lentil pancake", "lentil soup"]],
  ])("sees no list in %s", async (_, text, queries) => { expect((await after(text, queries)).plan()).toBeNull(); });

  it("reads the earlier request when the user only agrees", async () => {
    const earlier = "lentil soup and garlic bread";
    expect(all(await after("yes, both of them", ["lentil soup"], { earlier }))).toEqual(["Alpha"]);
    expect((await after("only the lentil soup", ["lentil soup"], { earlier })).plan()).not.toBeUndefined();
  });
});

describe("what a yes agrees to", () => {
  it.each(["₹240. Shall I place the order?", "I've added two dosas, shall I order?", "Fries are not sold here. I can also add rings. Shall I order it?", "Dosa add kar diya hai, order kar doon?",
    "डोसा ऐड कर दिया है, ऑर्डर कर दूँ?", "Would you like to order this, or add anything else?", "Ready to order?", "Okay?"])("%j asks for the order", (t) => expect(asksFor(t)).toBe("order"));
  it.each(["Should I clear the cart and add all three burgers instead?", "Would you like me to add two fries?", "Want to replace it? Or order both from here?", "Raita bhi add kar doon?", "Dosa hata ke idli kar doon?", "इडली भी जोड़ दूँ?"])("%j asks for a change", (t) => expect(asksFor(t)).toBe("change"));
  it("cannot tell when both are asked", () => expect(asksFor("Would you like to place this order? Should I add something else instead?")).toBe("unclear"));

  const chat = (reply: string, answer: string) => readTurn([
    { id: "1", role: "user", parts: [{ type: "text", text: "a burger and fries" }] },
    { id: "2", role: "assistant", parts: [
      { type: "dynamic-tool", toolName: "preview_order", toolCallId: "c", state: "output-available", input: {}, output: { content: [{ type: "text", text: JSON.stringify({ confirmation_id: "conf_1", total: 240 }) }] } },
      { type: "text", text: reply },
    ] },
    { id: "3", role: "user", parts: [{ type: "text", text: answer }] },
  ]);
  it("does not order an incomplete cart on a yes to a change", () => {
    expect(chat("I added a burger. Should I add the fries too?", "yes")).toMatchObject({ approved: null, agreedChange: true, request: "a burger and fries" });
    expect(chat("Shall I order? Or should I add fries?", "yes")).toMatchObject({ approved: null, agreedChange: false, previewFirst: true });
  });
  it("still orders when the user says to order, or was asked only that", () => {
    expect(chat("I added a burger. Should I add the fries too?", "Yes, place the order").approved).not.toBeNull();
    expect(chat("Fries are not available. Shall I order the burger?", "yes").approved).not.toBeNull();
  });
});
