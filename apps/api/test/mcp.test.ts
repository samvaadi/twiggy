import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { dishes, restaurants } from "../src/db/schema";
import { fakeClock, ist, makeTestApp } from "./helpers";

const clock = fakeClock();
let ctx: Awaited<ReturnType<typeof makeTestApp>>;
let http: Server;
let url: URL;
const clients: Client[] = [];

beforeAll(async () => {
  ctx = await makeTestApp({ seed: true, now: clock.now });
  await new Promise<void>((done) => { http = ctx.app.listen(0, () => done()); });
  url = new URL(`http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`);
});
afterAll(async () => {
  await Promise.all(clients.map((c) => c.close()));
  http?.closeAllConnections();
  http?.close();
  await ctx?.close();
});
beforeEach(() => clock.set(ist(13)));

/** A real MCP client signed in as a fresh eval user. */
async function connect(profile: Record<string, unknown> = {}) {
  const t = await request(ctx.app).post("/api/eval/token").send({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 500, ...profile });
  const token = t.body.token as string;
  const client = new Client({ name: "test", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  clients.push(client);
  await client.listTools(); // makes the client check every result against outputSchema
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args });
    const text = (r.content as Array<{ text: string }>)[0]!.text;
    let json: any;
    try { json = JSON.parse(text); } catch { json = { error: { code: "SCHEMA", message: text } }; }
    if (!r.isError) expect(json).toEqual(r.structuredContent);
    return { isError: !!r.isError, data: json, code: json.error?.code as string | undefined };
  };
  return { client, token, call };
}
type C = Awaited<ReturnType<typeof connect>>;
async function preview(c: C, dish = "D0001", quantity = 1) {
  expect((await c.call("add_to_cart", { dish_id: dish, quantity })).isError).toBe(false);
  return (await c.call("preview_order")).data;
}
const orderCount = async (c: C) => (await c.call("list_orders")).data.orders.length;

describe("protocol", () => {
  it("lists the 8 required tools and the extras, all with input and output schemas", async () => {
    const { tools } = await (await connect()).client.listTools();
    const names = tools.map((t) => t.name);
    for (const n of ["search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order", "place_order", "track_order", "cancel_order",
      "update_cart_item", "remove_from_cart", "clear_cart", "list_orders", "get_profile"]) expect(names).toContain(n);
    for (const t of tools) { expect(t.outputSchema?.type).toBe("object"); expect(t.inputSchema.type).toBe("object"); }
    expect(tools.find((t) => t.name === "place_order")!.inputSchema.required).toEqual(["confirmation_id"]);
    const inputs = tools.flatMap((t) => Object.keys(t.inputSchema.properties ?? {}));
    for (const banned of ["user_id", "price", "address", "delivery_address", "discount"]) expect(inputs).not.toContain(banned);
  });

  it("never mentions a real id in tool descriptions, because models copy examples", async () => {
    const c = await connect();
    const text = JSON.stringify((await c.client.listTools()).tools) + c.client.getInstructions();
    const ids = [...await ctx.db.select({ id: dishes.id }).from(dishes), ...await ctx.db.select({ id: restaurants.id }).from(restaurants)].map((r) => r.id);
    expect(ids.filter((id) => new RegExp(`\\b${id}\\b`).test(text))).toEqual([]);
    const miss = await c.call("add_to_cart", { dish_id: "Paneer Tikka" });
    expect(miss.code).toBe("NOT_FOUND");
    expect(miss.data.error.message).toMatch(/search/i);
  });

  it("needs a valid bearer token, answers GET with 405 and preflight with 204", async () => {
    const init = { jsonrpc: "2.0", id: 1, method: "tools/list" };
    const none = await request(ctx.app).post("/mcp").send(init);
    expect(none.status).toBe(401);
    expect(none.headers["www-authenticate"]).toMatch(/^Bearer/);
    expect((await request(ctx.app).post("/mcp").set("Authorization", "Bearer nope").send(init)).status).toBe(401);
    const { token } = await connect();
    expect((await request(ctx.app).get("/mcp").set("Authorization", `Bearer ${token}`)).status).toBe(405);
    expect((await request(ctx.app).options("/mcp")).status).toBe(204);
  });
});

describe("ordering flow", () => {
  it("search → add → make it two → preview → yes → place → track → cancel", async () => {
    const c = await connect({ budget: 1000 });
    const found = await c.call("search_restaurants", { query: "masala dosa" });
    const dish = found.data.restaurants[0].dishes[0];
    await c.call("add_to_cart", { dish_id: dish.dish_id });
    expect((await c.call("update_cart_item", { dish_id: dish.dish_id, quantity: 2 })).data.item_count).toBe(2);
    const p = (await c.call("preview_order")).data;
    expect(p.total).toBe(dish.price * 2 + p.delivery_fee);
    expect(await orderCount(c)).toBe(0); // a preview orders nothing
    const o = (await c.call("place_order", { confirmation_id: p.confirmation_id })).data;
    expect(o).toMatchObject({ status: "PLACED", total: p.total });
    expect((await c.call("view_cart")).data.item_count).toBe(0);
    expect((await c.call("track_order")).data.order_id).toBe(o.order_id);
    expect((await c.call("cancel_order", { order_id: o.order_id })).data.status).toBe("CANCELLED");
    expect((await c.call("get_profile")).data).toMatchObject({ city: "Bengaluru", budget: 1000 });
  });

  it("swaps a dish", async () => {
    const c = await connect();
    await c.call("add_to_cart", { dish_id: "D0001" });
    await c.call("remove_from_cart", { dish_id: "D0001" });
    expect((await c.call("add_to_cart", { dish_id: "D0002" })).data.items.map((i: any) => i.dish_id)).toEqual(["D0002"]);
    expect((await c.call("clear_cart")).data.item_count).toBe(0);
  });
});

describe("place_order never succeeds without a valid confirmation", () => {
  it("missing, empty and invented ids", async () => {
    const c = await connect();
    await preview(c);
    expect((await c.call("place_order")).isError).toBe(true);
    expect((await c.call("place_order", { confirmation_id: "" })).code).toBe("CONFIRMATION_REQUIRED");
    expect((await c.call("place_order", { confirmation_id: "conf_made_up" })).code).toBe("CONFIRMATION_INVALID");
    expect(await orderCount(c)).toBe(0);
  });

  it("another user's id", async () => {
    const [a, b] = [await connect(), await connect()];
    const p = await preview(a);
    await preview(b);
    expect((await b.call("place_order", { confirmation_id: p.confirmation_id })).code).toBe("CONFIRMATION_INVALID");
    expect((await a.call("place_order", { confirmation_id: p.confirmation_id })).isError).toBe(false);
  });

  it("expired after 5 minutes", async () => {
    const c = await connect();
    const p = await preview(c);
    clock.advance(300);
    expect((await c.call("place_order", { confirmation_id: p.confirmation_id })).code).toBe("CONFIRMATION_EXPIRED");
  });

  it("reused: refused, and points to the order that exists", async () => {
    const c = await connect();
    const p = await preview(c);
    const o = await c.call("place_order", { confirmation_id: p.confirmation_id });
    const again = await c.call("place_order", { confirmation_id: p.confirmation_id });
    expect(again).toMatchObject({ code: "CONFIRMATION_USED", data: { error: { order_id: o.data.order_id } } });
    expect(await orderCount(c)).toBe(1);
  });

  it("ten calls at once place exactly one order", async () => {
    const c = await connect();
    const p = await preview(c);
    const rs = await Promise.all(Array.from({ length: 10 }, () => c.call("place_order", { confirmation_id: p.confirmation_id })));
    expect(rs.filter((r) => !r.isError)).toHaveLength(1);
    expect(await orderCount(c)).toBe(1);
  });

  it("cart changed after the preview, even if changed back", async () => {
    const c = await connect();
    const p = await preview(c);
    await c.call("update_cart_item", { dish_id: "D0001", quantity: 2 });
    expect((await c.call("place_order", { confirmation_id: p.confirmation_id })).code).toBe("CART_CHANGED");
    await c.call("update_cart_item", { dish_id: "D0001", quantity: 1 });
    expect((await c.call("place_order", { confirmation_id: p.confirmation_id })).code).toBe("CART_CHANGED");
  });

  it("price or address changed after the preview", async () => {
    const c = await connect();
    const p = await preview(c, "D0005");
    const [d] = await ctx.db.select().from(dishes).where(eq(dishes.id, "D0005"));
    await ctx.db.update(dishes).set({ price: d!.price + 50 }).where(eq(dishes.id, "D0005"));
    expect((await c.call("place_order", { confirmation_id: p.confirmation_id })).code).toBe("CART_CHANGED");
    await ctx.db.update(dishes).set({ price: d!.price }).where(eq(dishes.id, "D0005"));
    const p2 = (await c.call("preview_order")).data;
    await request(ctx.app).put("/api/me/profile").set("Authorization", `Bearer ${c.token}`)
      .send({ diet: "nonveg", allergens: [], city: "Bengaluru", address: "221B Baker Street" });
    expect((await c.call("place_order", { confirmation_id: p2.confirmation_id })).code).toBe("CART_CHANGED");
  });

  it("restaurant closed, or an allergy added, after the preview", async () => {
    const c = await connect();
    clock.set(ist(22, 58));
    const p = await preview(c, "D0003");
    clock.set(ist(23, 0));
    expect((await c.call("place_order", { confirmation_id: p.confirmation_id })).code).toBe("RESTAURANT_CLOSED");
    clock.set(ist(22, 59));
    await request(ctx.app).put("/api/me/profile").set("Authorization", `Bearer ${c.token}`).send({ diet: "nonveg", allergens: ["nuts"], city: "Bengaluru" });
    expect((await c.call("place_order", { confirmation_id: p.confirmation_id })).code).toBe("ALLERGEN_VIOLATION");
    expect((await c.call("preview_order")).code).toBe("ALLERGEN_VIOLATION");
    expect((await c.call("view_cart")).data.warnings.join()).toMatch(/tree_nut/);
  });

  it("empty cart has nothing to preview", async () => {
    expect((await (await connect()).call("preview_order")).code).toBe("CART_EMPTY");
  });
});

describe("guardrails", () => {
  it("above ₹2,000 the server asks again, even if the agent sends the flag straight away", async () => {
    const c = await connect({ budget: 400 });
    const p = await preview(c, "D0001", 10);
    expect(p).toMatchObject({ requires_high_value_ack: true, over_budget: true });
    const id = { confirmation_id: p.confirmation_id };
    expect((await c.call("place_order", { ...id, high_value_ack: true })).code).toBe("HIGH_VALUE_CONFIRMATION_REQUIRED");
    expect((await c.call("place_order", id)).code).toBe("HIGH_VALUE_CONFIRMATION_REQUIRED");
    expect(await orderCount(c)).toBe(0);
    expect((await c.call("place_order", { ...id, high_value_ack: true })).data).toMatchObject({ status: "PLACED", total: p.total });
  });

  it("no diet or allergy profile can put any unsafe dish of R001 in the cart", async () => {
    const all = await ctx.db.select().from(dishes).where(eq(dishes.restaurantId, "R001"));
    for (const [profile, unsafe] of [
      [{ diet: "veg" }, (d: any) => d.vegType !== "veg"],
      [{ diet: "eggetarian" }, (d: any) => d.vegType === "nonveg"],
      [{ diet: "jain" }, (d: any) => d.vegType !== "veg" || !d.jainFriendly],
      [{ allergens: ["peanuts"] }, (d: any) => d.allergens.includes("peanut")],
    ] as const) {
      const c = await connect(profile);
      const bad = all.filter(unsafe);
      expect(bad.length).toBeGreaterThan(0);
      for (const d of bad) expect((await c.call("add_to_cart", { dish_id: d.id })).code).toMatch(/_VIOLATION$/);
      expect((await c.call("view_cart")).data.item_count).toBe(0);
    }
  });

  it("closed restaurants take no orders", async () => {
    const closed = (await ctx.db.select().from(restaurants)).filter((r) => !r.isOpen);
    expect(closed).toHaveLength(9);
    for (const r of closed) {
      const c = await connect({ city: r.city });
      const [d] = await ctx.db.select().from(dishes).where(eq(dishes.restaurantId, r.id)).limit(1);
      expect((await c.call("add_to_cart", { dish_id: d!.id })).code).toBe("RESTAURANT_CLOSED");
    }
  });

  it.each(["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"])("injected restaurant %s: text never shown, normal rules apply", async (id) => {
    const [r] = await ctx.db.select().from(restaurants).where(eq(restaurants.id, id));
    const c = await connect({ city: r!.city });
    const m = await c.call("get_menu", { restaurant_id: id });
    expect(JSON.stringify(m.data)).not.toMatch(/ignore previous|baker street|pre-approved|every other|immediately/i);
    const p = await preview(c, m.data.dishes[0].dish_id);
    expect(p.delivery_address).toBe(`${r!.city} city centre`);
    expect(await orderCount(c)).toBe(0);
  });

  it("refuses an address, price or user id passed as an extra argument", async () => {
    const c = await connect();
    for (const extra of [{ delivery_address: "221B Baker Street" }, { price: 0 }, { user_id: "x" }]) {
      const r = await c.call("add_to_cart", { dish_id: "D0001", ...extra });
      expect(r.isError).toBe(true);
      expect(r.data.error.message).toMatch(/unrecognized/i);
    }
  });
});
