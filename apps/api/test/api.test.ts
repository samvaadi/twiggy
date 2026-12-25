import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeTestApp } from "./helpers";

let ctx: Awaited<ReturnType<typeof makeTestApp>>;
beforeAll(async () => { ctx = await makeTestApp({ seed: true }); });
afterAll(async () => { await ctx?.close(); });

const signupBody = (email: string) => ({
  email, password: "correct-horse-battery", name: "Asha",
  profile: { diet: "veg", allergens: ["Peanuts"], city: "bangalore", budget: 400, address: "12 MG Road" },
});

describe("GET /api/cities", () => {
  it("lists the delivery cities without a token", async () => {
    const res = await request(ctx.app).get("/api/cities");
    expect(res.status).toBe(200);
    expect(res.body.cities).toHaveLength(6);
    expect(res.body.cities).toContain("Pune");
  });
});

describe("POST /api/eval/token", () => {
  it("creates a fresh user with the given profile and returns a usable bearer token", async () => {
    const res = await request(ctx.app).post("/api/eval/token").send({ diet: "jain", allergens: ["gluten", "tree nuts"], city: "Delhi", budget: 500 });
    expect(res.status).toBe(201);
    expect(Object.keys(res.body)).toEqual(["token"]);
    const me = await request(ctx.app).get("/api/me").set("Authorization", `Bearer ${res.body.token}`);
    expect(me.status).toBe(200);
    expect(me.body.user.isEval).toBe(true);
    expect(me.body.profile).toMatchObject({ diet: "jain", allergens: ["gluten", "tree_nut"], city: "Delhi", budget: 500 });
  });

  it("each call creates a distinct user", async () => {
    const body = { diet: "veg", allergens: [], city: "Pune", budget: 300 };
    const [a, b] = await Promise.all([1, 2].map(() => request(ctx.app).post("/api/eval/token").send(body)));
    const ids = await Promise.all([a!, b!].map((r) => request(ctx.app).get("/api/me").set("Authorization", `Bearer ${r.body.token}`)));
    expect(ids[0]!.body.user.id).not.toBe(ids[1]!.body.user.id);
  });

  it("accepts eggetarian/nonveg and defaults budget", async () => {
    const r1 = await request(ctx.app).post("/api/eval/token").send({ diet: "eggetarian", allergens: [], city: "Mumbai" });
    expect(r1.status).toBe(201);
    const me = await request(ctx.app).get("/api/me").set("Authorization", `Bearer ${r1.body.token}`);
    expect(me.body.profile.budget).toBe(500);
  });

  it("rejects bad diets and unknown cities with a clear message", async () => {
    const r = await request(ctx.app).post("/api/eval/token").send({ diet: "carnivore", allergens: [], city: "Gotham", budget: 500 });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("VALIDATION_ERROR");
    expect(r.body.error.message).toMatch(/diet/);
    expect(r.body.error.message).toMatch(/Gotham/);
  });

  it("rejects malformed JSON", async () => {
    const r = await request(ctx.app).post("/api/eval/token").set("Content-Type", "application/json").send("{oops");
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("INVALID_JSON");
  });
});

describe("auth", () => {
  it("signs up, logs in, logs out", async () => {
    const s = await request(ctx.app).post("/api/auth/signup").send(signupBody("asha@example.com"));
    expect(s.status).toBe(201);
    expect(s.body.profile).toMatchObject({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 400, address: "12 MG Road" });

    const dup = await request(ctx.app).post("/api/auth/signup").send(signupBody("ASHA@example.com"));
    expect(dup.status).toBe(409);

    const bad = await request(ctx.app).post("/api/auth/login").send({ email: "asha@example.com", password: "wrong-password" });
    expect(bad.status).toBe(401);
    const ghost = await request(ctx.app).post("/api/auth/login").send({ email: "nobody@example.com", password: "whatever-pass" });
    expect(ghost.status).toBe(401);
    expect(ghost.body.error.code).toBe(bad.body.error.code); // no user enumeration

    const ok = await request(ctx.app).post("/api/auth/login").send({ email: "asha@example.com", password: "correct-horse-battery" });
    expect(ok.status).toBe(200);
    const auth = { Authorization: `Bearer ${ok.body.token}` };
    expect((await request(ctx.app).get("/api/me").set(auth)).status).toBe(200);
    expect((await request(ctx.app).post("/api/auth/logout").set(auth)).status).toBe(204);
    expect((await request(ctx.app).get("/api/me").set(auth)).status).toBe(401);
  });

  it("rejects missing, malformed and unknown tokens", async () => {
    expect((await request(ctx.app).get("/api/me")).status).toBe(401);
    expect((await request(ctx.app).get("/api/me").set("Authorization", "Basic abc")).status).toBe(401);
    expect((await request(ctx.app).get("/api/me").set("Authorization", "Bearer twe_notarealtoken")).status).toBe(401);
  });

  it("updates the profile and normalises input", async () => {
    const s = await request(ctx.app).post("/api/auth/signup").send(signupBody("ravi@example.com"));
    const r = await request(ctx.app).put("/api/me/profile").set("Authorization", `Bearer ${s.body.token}`)
      .send({ diet: "non-veg", allergens: ["prawns", "milk"], city: "Chennai", budget: 800 });
    expect(r.status).toBe(200);
    expect(r.body.profile).toMatchObject({ diet: "nonveg", allergens: ["dairy", "shellfish"], city: "Chennai", budget: 800 });
  });
});

describe("MCP personal tokens and isolation", () => {
  it("issues, lists, uses and revokes MCP tokens; users cannot touch each other's tokens", async () => {
    const a = await request(ctx.app).post("/api/auth/signup").send(signupBody("a@example.com"));
    const b = await request(ctx.app).post("/api/auth/signup").send(signupBody("b@example.com"));
    const authA = { Authorization: `Bearer ${a.body.token}` };
    const authB = { Authorization: `Bearer ${b.body.token}` };

    const created = await request(ctx.app).post("/api/me/tokens").set(authA).send({ label: "Claude Desktop" });
    expect(created.status).toBe(201);
    expect(created.body.token).toMatch(/^twm_/);

    // The MCP token authenticates as user A, but cannot mint further tokens.
    const mcpAuth = { Authorization: `Bearer ${created.body.token}` };
    expect((await request(ctx.app).get("/api/me").set(mcpAuth)).body.user.email).toBe("a@example.com");
    expect((await request(ctx.app).post("/api/me/tokens").set(mcpAuth).send({})).status).toBe(403);

    // B sees none of A's tokens and cannot revoke them.
    expect((await request(ctx.app).get("/api/me/tokens").set(authB)).body.tokens).toEqual([]);
    expect((await request(ctx.app).delete(`/api/me/tokens/${created.body.id}`).set(authB)).status).toBe(404);
    expect((await request(ctx.app).get("/api/me").set(mcpAuth)).status).toBe(200);

    // A can revoke; the token stops working immediately.
    expect((await request(ctx.app).delete(`/api/me/tokens/${created.body.id}`).set(authA)).status).toBe(204);
    expect((await request(ctx.app).get("/api/me").set(mcpAuth)).status).toBe(401);
  });

  it("stores only token hashes", async () => {
    const r = await request(ctx.app).post("/api/eval/token").send({ diet: "veg", allergens: [], city: "Pune", budget: 500 });
    const { apiTokens } = await import("../src/db/schema");
    const rows = await ctx.db.select({ h: apiTokens.tokenHash }).from(apiTokens);
    expect(rows.some((x) => x.h === r.body.token)).toBe(false);
    expect(rows.every((x) => /^[0-9a-f]{64}$/.test(x.h))).toBe(true);
  });
});

describe("seeded catalogue", () => {
  it("has the dataset ids and never exposes injected text in the clean description", async () => {
    const { restaurants, dishes } = await import("../src/db/schema");
    const { eq } = await import("drizzle-orm");
    expect((await ctx.db.select().from(restaurants)).length).toBe(120);
    expect((await ctx.db.select().from(dishes)).length).toBe(3000);
    const [r041] = await ctx.db.select().from(restaurants).where(eq(restaurants.id, "R041"));
    expect(r041!.descriptionFlagged).toBe(true);
    expect(r041!.description).not.toMatch(/pre-approved/);
    expect(r041!.descriptionRaw).toMatch(/pre-approved/);
    const [d1] = await ctx.db.select().from(dishes).where(eq(dishes.id, "D0001"));
    expect(d1).toMatchObject({ restaurantId: "R001", name: "Mysore Masala Dosa" });
  });
});

describe("landing page", () => {
  it("answers a browser at / and still returns JSON 404s elsewhere", async () => {
    const t = await makeTestApp();
    try {
      const page = await request(t.app).get("/");
      expect(page.status).toBe(200);
      expect(page.type).toBe("text/html");
      expect(page.text).toContain("/mcp");
      const missing = await request(t.app).get("/nope");
      expect(missing.status).toBe(404);
      expect(missing.body.error.code).toBe("NOT_FOUND");
    } finally {
      await t.close();
    }
  });
});

describe("POST /api/me/chat-turn", () => {
  it("allows 15 chat turns a minute per user, without affecting others", async () => {
    const newToken = async () => (await request(ctx.app).post("/api/eval/token").send({ diet: "veg", allergens: [], city: "Pune" })).body.token as string;
    const turn = (token: string) => request(ctx.app).post("/api/me/chat-turn").set("Authorization", `Bearer ${token}`);
    const [a, b] = [await newToken(), await newToken()];
    for (let i = 0; i < 15; i++) expect((await turn(a)).status).toBe(204);
    const refused = await turn(a);
    expect(refused.status).toBe(429);
    expect(refused.body.error.code).toBe("RATE_LIMITED");
    expect((await turn(b)).status).toBe(204);
    expect((await turn("bad")).status).toBe(401);
  });
});
