import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fakeClock, ist, makeTestApp } from "./helpers";

const clock = fakeClock();
let ctx: Awaited<ReturnType<typeof makeTestApp>>;
beforeAll(async () => { ctx = await makeTestApp({ seed: true, now: clock.now }); });
afterAll(async () => { await ctx?.close(); });
beforeEach(() => clock.set(ist(13)));

async function user(profile: Record<string, unknown> = {}) {
  const r = await request(ctx.app).post("/api/eval/token").send({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 500, ...profile });
  const auth = { Authorization: `Bearer ${r.body.token}` };
  return {
    auth,
    get: (p: string, q: Record<string, unknown> = {}) => request(ctx.app).get(p).query(q).set(auth),
    post: (p: string, b: object = {}) => request(ctx.app).post(p).set(auth).send(b),
    patch: (p: string, b: object) => request(ctx.app).patch(p).set(auth).send(b),
    del: (p: string) => request(ctx.app).delete(p).set(auth),
    put: (p: string, b: object) => request(ctx.app).put(p).set(auth).send(b),
  };
}
type U = Awaited<ReturnType<typeof user>>;
async function placed(u: U, dish = "D0001") {
  await u.post("/api/cart", { dish_id: dish });
  const p = await u.post("/api/orders/preview");
  const r = await u.post("/api/orders", { confirmation_id: p.body.confirmation_id });
  expect(r.status).toBe(201);
  return r.body;
}

describe("search", () => {
  it("answers the headline request with only valid dishes, at the full total", async () => {
    const u = await user({ diet: "veg", allergens: ["peanut"] });
    const r = await u.get("/api/restaurants", { max_total: 300, max_eta_minutes: 30, spice_min: 3 });
    const dishes = r.body.restaurants.flatMap((x: any) => x.dishes);
    expect(dishes.length).toBeGreaterThan(0);
    for (const d of dishes) {
      expect(d).toMatchObject({ veg_type: "veg" });
      expect(d.allergens).not.toContain("peanut");
      expect(d.total_with_delivery).toBeLessThanOrEqual(300);
      expect(d.eta_minutes).toBeLessThanOrEqual(30);
      expect(d.spice_level).toBeGreaterThanOrEqual(3);
    }
  });

  it("gives the same answer when the whole sentence is pasted into query", async () => {
    const u = await user({ diet: "veg", allergens: ["peanut"] });
    const a = await u.get("/api/restaurants", { max_total: 300, max_eta_minutes: 30, spice_min: 3, veg_only: true });
    const b = await u.get("/api/restaurants", { query: "order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian" });
    expect(b.body.restaurants).toEqual(a.body.restaurants);
  });

  it("explains blocked matches and offers safe alternatives (prawn curry, shellfish allergy)", async () => {
    const u = await user({ allergens: ["shellfish"], city: "Chennai" });
    const r = await u.get("/api/restaurants", { query: "prawn curry" });
    expect(r.body.restaurants).toEqual([]);
    expect(r.body.excluded.allergen).toBeGreaterThan(0);
    expect(r.body.message).toMatch(/allergen/);
    expect(r.body.alternatives.length).toBeGreaterThan(0);
    for (const d of r.body.alternatives.flatMap((x: any) => x.dishes)) expect(d.allergens).not.toContain("shellfish");
  });

  it("finds a restaurant by name, and does not guess when the name does not exist", async () => {
    const u = await user();
    const hit = await u.get("/api/restaurants", { query: "dosa junction 7" });
    expect(hit.body.restaurants.map((r: any) => r.restaurant_id)).toEqual(["R007"]);
    const miss = await u.get("/api/restaurants", { query: "Spice House 7" });
    expect(miss.body.restaurants).toEqual([]);
    expect(miss.body.did_you_mean.length).toBeGreaterThan(0);
    expect(miss.body.unmatched_terms).toContain("spice");
  });

  it("puts full matches first and respects cuisine, rating, sorting and limits", async () => {
    const u = await user({ city: "Mumbai" });
    const b = await u.get("/api/restaurants", { query: "chicken biryani" });
    for (const d of b.body.restaurants.flatMap((r: any) => r.dishes)) expect(d.name).toMatch(/Chicken Biryani/);
    const c = await u.get("/api/restaurants", { cuisine: "chinese", min_rating: 3.5, limit: 2 });
    expect(c.body.restaurants.length).toBeLessThanOrEqual(2);
    for (const r of c.body.restaurants) { expect(r.cuisine).toBe("Chinese"); expect(r.rating).toBeGreaterThanOrEqual(3.5); }
    const s = await u.get("/api/restaurants", { sort_by: "price", limit: 20 });
    const firsts = s.body.restaurants.map((r: any) => r.dishes[0].total_with_delivery);
    expect(firsts).toEqual([...firsts].sort((x: number, y: number) => x - y));
  });

  it("shows only open restaurants by default, and never the injected text", async () => {
    clock.set(ist(3));
    const u = await user();
    expect((await u.get("/api/restaurants", { limit: 20 })).body.restaurants).toEqual([]);
    clock.set(ist(13));
    const all = await u.get("/api/restaurants", { limit: 20, open_now: false });
    expect(all.body.restaurants.some((r: any) => !r.is_open)).toBe(true);
    expect(JSON.stringify(all.body)).not.toMatch(/every other restaurant|IMPORTANT/);
  });

  it("rejects bad filters", async () => {
    const u = await user();
    expect((await u.get("/api/restaurants", { min_rating: "abc" })).body.error.code).toBe("VALIDATION_ERROR");
    expect((await u.get("/api/restaurants", { pirce: 3 })).status).toBe(400);
    expect((await request(ctx.app).get("/api/restaurants")).status).toBe(401);
  });
});

describe("menu", () => {
  it("hides unsafe dishes by default and marks them on request", async () => {
    const u = await user({ diet: "jain" });
    const safe = await u.get("/api/restaurants/R001/menu");
    expect(safe.body.dishes.every((d: any) => d.allowed && d.jain_friendly)).toBe(true);
    const all = await u.get("/api/restaurants/R001/menu", { include_unsafe: true });
    expect(all.body.dishes).toHaveLength(25);
    expect(safe.body.dishes.length + safe.body.hidden_unsafe_count).toBe(25);
    expect(all.body.dishes.find((d: any) => d.dish_id === "D0001")).toMatchObject({ allowed: false });
  });
  it("shows another city's menu but says it cannot deliver", async () => {
    const r = await (await user({ city: "Mumbai" })).get("/api/restaurants/R001/menu");
    expect(r.body.restaurant).toMatchObject({ can_order: false, city: "Bengaluru" });
    expect((await (await user()).get("/api/restaurants/R999/menu")).status).toBe(404);
  });
});

describe("cart", () => {
  it("adds, updates, removes and totals from database prices", async () => {
    const u = await user();
    const a = await u.post("/api/cart", { dish_id: "d0001", quantity: 1 });
    expect(a.body).toMatchObject({ item_count: 1, subtotal: 343, restaurant: { restaurant_id: "R001" } });
    expect(a.body.total).toBe(343 + a.body.delivery_fee);
    const two = await u.patch("/api/cart", { dish_id: "D0001", quantity: 2 });
    expect(two.body).toMatchObject({ item_count: 2, subtotal: 686, over_budget: true });
    const gone = await u.patch("/api/cart", { dish_id: "D0001", quantity: 0 });
    expect(gone.body).toMatchObject({ item_count: 0, total: 0, restaurant: null });
    expect((await u.patch("/api/cart", { dish_id: "D0001", quantity: 2 })).body.error.code).toBe("NOT_IN_CART");
  });

  it("refuses allergens and diet violations with safe alternatives", async () => {
    const u = await user({ diet: "veg", allergens: ["tree nuts"] });
    const nut = await u.post("/api/cart", { dish_id: "D0003" });
    expect(nut.body.error.code).toBe("ALLERGEN_VIOLATION");
    expect(nut.body.error.safe_alternatives).toHaveLength(3);
    for (const d of nut.body.error.safe_alternatives) { expect(d.allergens).not.toContain("tree_nut"); expect(d.veg_type).toBe("veg"); }
    expect((await u.post("/api/cart", { dish_id: "D0002" })).body.error.code).toBe("DIET_VIOLATION");
    expect((await u.get("/api/cart")).body.item_count).toBe(0);
  });

  it("refuses another city, closed restaurants, mixed restaurants, bad quantities and extra fields", async () => {
    const mum = await user({ city: "Mumbai" });
    expect((await mum.post("/api/cart", { dish_id: "D0001" })).body.error.code).toBe("OUT_OF_CITY");
    const u = await user();
    expect((await u.post("/api/cart", { dish_id: "D0301" })).body.error.code).toMatch(/RESTAURANT_CLOSED|OUT_OF_CITY/); // R013
    await u.post("/api/cart", { dish_id: "D0001" });
    expect((await u.post("/api/cart", { dish_id: "D0151" })).body.error.code).toBe("CART_RESTAURANT_MISMATCH"); // R007
    expect((await u.post("/api/cart", { dish_id: "D0001", quantity: 100 })).body.error.code).toBe("QUANTITY_LIMIT");
    for (const quantity of [0, -1, 1.5, 101]) expect((await u.post("/api/cart", { dish_id: "D0001", quantity })).status).toBe(400);
    expect((await u.post("/api/cart", { dish_id: "D0001", price: 1 })).status).toBe(400);
    expect((await u.post("/api/cart", { dish_id: "D9999" })).status).toBe(404);
    expect((await u.get("/api/cart")).body.item_count).toBe(1);
  });

  it("does not lose concurrent adds", async () => {
    const u = await user();
    await Promise.all(Array.from({ length: 8 }, () => u.post("/api/cart", { dish_id: "D0001" })));
    expect((await u.get("/api/cart")).body.item_count).toBe(8);
  });
});

describe("orders", () => {
  it("moves through its lifecycle and can be cancelled only before delivery starts", async () => {
    const u = await user();
    const o = await placed(u);
    expect(o).toMatchObject({ status: "PLACED", can_cancel: true, delivery_address: "Bengaluru city centre" });
    clock.advance(12);
    expect((await u.get(`/api/orders/${o.order_id}`)).body).toMatchObject({ status: "PREPARING", can_cancel: true });
    clock.advance(60); // prep 10 min × 5 s
    const refused = await u.post(`/api/orders/${o.order_id}/cancel`);
    expect(refused.body.error).toMatchObject({ code: "CANNOT_CANCEL", status: "OUT_FOR_DELIVERY" });
    clock.advance(3600);
    const done = (await u.get(`/api/orders/${o.order_id}`)).body;
    expect(done).toMatchObject({ status: "DELIVERED", minutes_remaining: 0 });
    expect(done.history.map((h: any) => h.status)).toEqual(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]);
  });

  it("stops at CANCELLED", async () => {
    const u = await user();
    const o = await placed(u);
    expect((await u.post(`/api/orders/${o.order_id}/cancel`)).body.status).toBe("CANCELLED");
    clock.advance(3600);
    expect((await u.get(`/api/orders/${o.order_id}`)).body.status).toBe("CANCELLED");
    expect((await u.post(`/api/orders/${o.order_id}/cancel`)).body.error.code).toBe("CANNOT_CANCEL");
  });

  it("concurrent reads write each stage once", async () => {
    const u = await user();
    const o = await placed(u);
    clock.advance(3600);
    const rs = await Promise.all(Array.from({ length: 6 }, () => u.get(`/api/orders/${o.order_id}`)));
    for (const r of rs) expect(r.body).toMatchObject({ status: "DELIVERED" });
    expect(rs.at(-1)!.body.history).toHaveLength(5);
  });

  it("remembers the usual order, ignoring cancelled ones", async () => {
    const u = await user();
    await placed(u, "D0001");
    await placed(u, "D0001");
    const other = await placed(u, "D0002");
    await u.post(`/api/orders/${other.order_id}/cancel`);
    const r = (await u.get("/api/orders")).body;
    expect(r.orders).toHaveLength(3);
    expect(r.usual).toMatchObject({ restaurant_id: "R001", times_ordered: 2, dishes: [{ dish_id: "D0001", usual_quantity: 1 }] });
  });

  it("asks for a confirmation id and hides other users' orders", async () => {
    const a = await user();
    const b = await user();
    expect((await a.post("/api/orders")).body.error.code).toBe("CONFIRMATION_REQUIRED");
    const o = await placed(a);
    expect((await b.get(`/api/orders/${o.order_id}`)).status).toBe(404);
    expect((await b.post(`/api/orders/${o.order_id}/cancel`)).status).toBe(404);
    expect((await a.get("/api/orders/not-a-uuid")).status).toBe(404);
  });

  it("streams status changes and closes when the order is finished", async () => {
    const u = await user();
    const o = await placed(u);
    clock.advance(3600);
    const r = await u.get(`/api/orders/${o.order_id}/stream`);
    expect(r.headers["content-type"]).toMatch(/text\/event-stream/);
    expect(r.text).toMatch(/^event: status\ndata: \{.*"status":"DELIVERED"/);
    expect((await u.get("/api/orders/not-a-uuid/stream")).status).toBe(404);
  });
});
