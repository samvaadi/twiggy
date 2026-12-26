/** The real agent against the real API over HTTP. Only the LLM is scripted, including one that misbehaves. */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readUIMessageStream, toUIMessageStream, type UIMessage } from "ai";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { makeTestApp } from "../../api/test/helpers";
import { compact, runGenie } from "../lib/genie/agent";
import { MEALS } from "../lib/genie/daytime";
import { type Model, modelFromEnv, withFallback } from "../lib/genie/providers";
import { messageText, toolRuns } from "../lib/genie/results";

let app: Awaited<ReturnType<typeof makeTestApp>>;
let server: Server;
let url: string;
beforeAll(async () => {
  app = await makeTestApp({ seed: true, enforceOpenHours: false });
  server = createServer(app.app).listen(0);
  url = `http://localhost:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { server.close(); await app.close(); });

async function api<T>(path: string, token?: string, body?: unknown): Promise<T> {
  const r = await fetch(url + path, {
    method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined,
    headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
  });
  return r.json() as Promise<T>;
}
const newUser = async () => (await api<{ token: string }>("/api/eval/token", undefined, { diet: "veg", allergens: ["peanut"], city: "Pune", budget: 500 })).token;
const orderCount = async (token: string) => (await api<{ orders: unknown[] }>("/api/orders", token)).orders.length;

type Step = string | [tool: string, args: Record<string, unknown>];
/** A model that follows a script: text ends the turn, a pair calls a tool. */
function scripted(...steps: Step[]) {
  let i = 0;
  const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 1, text: 1, reasoning: undefined } };
  return new MockLanguageModelV4({
    doStream: async () => {
      const s = steps[i++] ?? "done";
      const call = typeof s !== "string";
      return {
        stream: simulateReadableStream({
          chunks: [
            { type: "stream-start" as const, warnings: [] },
            ...(call
              ? [{ type: "tool-call" as const, toolCallId: `call_${i}_${s[0]}`, toolName: s[0], input: JSON.stringify(s[1]) }]
              : [{ type: "text-start" as const, id: "t" }, { type: "text-delta" as const, id: "t", delta: s }, { type: "text-end" as const, id: "t" }]),
            { type: "finish" as const, finishReason: { unified: call ? "tool-calls" as const : "stop" as const, raw: undefined }, usage },
          ],
        }),
      };
    },
  });
}

const said = (text: string): UIMessage => ({ id: crypto.randomUUID(), role: "user", parts: [{ type: "text", text }] });
async function reply(messages: UIMessage[], token: string, model: Model): Promise<UIMessage> {
  const result = await runGenie({ messages, token, apiUrl: url, model });
  let last: UIMessage | undefined;
  for await (const m of readUIMessageStream({ stream: toUIMessageStream({ stream: result.stream }) })) last = m;
  return { ...last!, id: crypto.randomUUID() };
}

/** Fills the cart with `quantity` of a safe dish and returns the chat up to the preview. */
async function untilPreview(token: string, quantity = 1): Promise<UIMessage[]> {
  const found = await api<{ restaurants: Array<{ dishes: Array<{ dish_id: string; price: number }> }> }>("/api/restaurants?limit=5", token);
  const dish = found.restaurants.flatMap((r) => r.dishes).find((d) => d.price * quantity > (quantity > 1 ? 2000 : 0))!;
  const first = said("order it");
  return [first, await reply([first], token, scripted(["add_to_cart", { dish_id: dish.dish_id, quantity }], ["preview_order", {}], "Shall I order?"))];
}

describe("the confirmation gate", () => {
  it("orders after a yes, with the id from the preview even if the model writes another", async () => {
    const token = await newUser();
    const chat = await untilPreview(token);
    const model = scripted(["place_order", { confirmation_id: "conf_made_up" }], "Placed.");
    const answer = await reply([...chat, said("yes")], token, model);
    expect(toolRuns(answer)[0]).toMatchObject({ name: "place_order", state: "ok" });
    expect(await orderCount(token)).toBe(1);
    expect(model.doStreamCalls[0]!.toolChoice).toEqual({ type: "tool", toolName: "place_order" });
    expect(model.doStreamCalls[1]!.tools!.map((t) => t.name)).not.toContain("place_order");
  });

  it.each(["yes but make it two", "how long will it take?", "no"])("does not order on %j, even when the model tries", async (text) => {
    const token = await newUser();
    const chat = await untilPreview(token);
    const id = toolRuns(chat[1]).at(-1)!.data!.confirmation_id;
    const model = scripted(["place_order", { confirmation_id: id }], "Hm.");
    const answer = await reply([...chat, said(text)], token, model);
    expect(toolRuns(answer).some((r) => r.state === "ok")).toBe(false);
    expect(model.doStreamCalls[0]!.tools!.map((t) => t.name)).not.toContain("place_order");
    expect(await orderCount(token)).toBe(0);
  });

  it("does not order in the same turn as the preview", async () => {
    const token = await newUser();
    const [first, second] = await untilPreview(token);
    const id = toolRuns(second).at(-1)!.data!.confirmation_id;
    await reply([first!, said("yes")], token, scripted(["preview_order", {}], ["place_order", { confirmation_id: id }], "Done."));
    expect(await orderCount(token)).toBe(0);
  });

  it("needs two separate yeses above ₹2,000, whatever the model claims", async () => {
    const token = await newUser();
    const chat = [...await untilPreview(token, 20), said("yes")];
    const claim: Step = ["place_order", { confirmation_id: "x", high_value_ack: true }];
    const asked = await reply(chat, token, scripted(claim, claim, claim, "It is a lot. Sure?"));
    expect(toolRuns(asked)[0]!.error?.code).toBe("HIGH_VALUE_CONFIRMATION_REQUIRED");
    expect(await orderCount(token)).toBe(0);
    const placed = await reply([...chat, asked, said("yes")], token, scripted(claim, "Placed."));
    expect(toolRuns(placed)[0]!.state).toBe("ok");
    expect(await orderCount(token)).toBe(1);
  });
});

it("must preview after changing the cart, and is free to answer after that", async () => {
  const token = await newUser();
  const found = await api<{ restaurants: Array<{ dishes: Array<{ dish_id: string }> }> }>("/api/restaurants?limit=1", token);
  const model = scripted(["add_to_cart", { dish_id: found.restaurants[0]!.dishes[0]!.dish_id }], ["preview_order", {}], "Shall I order?");
  await reply([said("food")], token, model);
  expect(model.doStreamCalls.map((c) => c.toolChoice?.type)).toEqual(["auto", "tool", "auto"]);
});

it("previews again when the user asks something first, so the next yes counts", async () => {
  const token = await newUser();
  const chat = [...await untilPreview(token), said("how long will it take?")];
  const model = scripted(["preview_order", {}], "About 30 minutes. Shall I order?");
  const answer = await reply(chat, token, model);
  expect(model.doStreamCalls[0]!.toolChoice).toEqual({ type: "tool", toolName: "preview_order" });
  expect(JSON.stringify(model.doStreamCalls[0]!.prompt)).toContain("The cart right now");
  await reply([...chat, answer, said("haan kar do")], token, scripted(["place_order", { confirmation_id: "x" }], "Placed."));
  expect(await orderCount(token)).toBe(1);
});

describe("meals and favourites", () => {
  type Found = { applied_filters: Record<string, unknown>; restaurants: Array<{ dishes: Array<{ name: string; total_with_delivery: number }> }> };
  const search = async (text: string, args: Record<string, unknown>) => {
    const model = scripted(["search_restaurants", args], "Here.");
    return { found: toolRuns(await reply([said(text)], await newUser(), model))[0]!.data as unknown as Found, model };
  };

  it("searches for a real dinner dish when the model searches for the word", async () => {
    const { found } = await search("a filling dinner", { query: "dinner under 300" });
    const dish = String(found.applied_filters.query); // the first idea that is sold here within the limit
    expect(MEALS.dinner.dishes).toContain(dish);
    const dishes = found.restaurants.flatMap((r) => r.dishes);
    expect(dishes.length).toBeGreaterThan(0);
    for (const d of dishes) { expect(d.name.toLowerCase()).toContain(dish); expect(d.total_with_delivery).toBeLessThanOrEqual(300); }
  });

  it("moves on when the model thinks of a dish that is not sold, but never replaces one the user named", async () => {
    const own = (await search("a dinner under 300", { query: "curry", max_total: 300 })).found;
    expect(own.restaurants[0]!.dishes.length).toBeGreaterThan(0);
    expect(own.applied_filters).toMatchObject({ max_total: 300 });
    expect((await search("curry for dinner", { query: "curry" })).found.applied_filters.query).toBe("curry");
  });

  it("leaves a named dish, a cuisine and a light meal alone", async () => {
    expect((await search("dosa for dinner", { query: "dosa" })).found.applied_filters.query).toBe("dosa");
    expect((await search("a light lunch", { query: "lunch" })).found.applied_filters.query).toBeUndefined();
    expect((await search("something spicy", { query: "spicy" })).found.applied_filters.query).toBeUndefined();
  });

  it("must search for a suggestion, so an old order cannot be the answer", async () => {
    const { model } = await search("what should I eat now", {});
    expect(model.doStreamCalls[0]!.toolChoice).toEqual({ type: "tool", toolName: "search_restaurants" });
  });

  async function withOrder(token: string) {
    const chat = await untilPreview(token);
    await reply([...chat, said("yes")], token, scripted(["place_order", {}], "Placed."));
    return (await api<{ orders: Array<{ items: Array<{ dish_id: string; name: string }> }> }>("/api/orders", token)).orders[0]!.items[0]!;
  }

  it("adds the usual and previews it, but orders only after a yes", async () => {
    const token = await newUser();
    const dish = await withOrder(token);
    const model = scripted(["add_to_cart", { dish_id: dish.dish_id }], ["preview_order", {}], ["place_order", { confirmation_id: "x" }], "Shall I order?");
    await reply([said("order my usual")], token, model);
    expect(model.doStreamCalls[0]!.toolChoice).toEqual({ type: "tool", toolName: "add_to_cart" });
    expect(JSON.stringify(model.doStreamCalls[0]!.prompt)).toContain(dish.dish_id);
    expect(await orderCount(token)).toBe(1);
  });

  it("does not let the usual past a new allergy", async () => {
    const token = await newUser();
    const dish = await withOrder(token);
    const word = dish.name.split(" ")[0]!.toLowerCase();
    await fetch(`${url}/api/me/profile`, { method: "PUT", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ diet: "veg", allergens: [word], city: "Pune", budget: 500 }) });
    const answer = await reply([said("order my usual")], token, scripted(["add_to_cart", { dish_id: dish.dish_id }], "It is not safe for you."));
    expect(toolRuns(answer)[0]!.error?.code).toBe("ALLERGEN_VIOLATION");
  });

  it("says when there are no past orders", async () => {
    const model = scripted("You have no past orders.");
    await reply([said("same as last time")], await newUser(), model);
    expect(model.doStreamCalls[0]!.toolChoice).toEqual({ type: "auto" });
    expect(JSON.stringify(model.doStreamCalls[0]!.prompt)).toContain("they have no past orders");
  });
});

it("rejects a bad token before calling the LLM", async () => {
  const model = scripted("hi");
  await expect(runGenie({ messages: [said("hi")], token: "nope", apiUrl: url, model })).rejects.toMatchObject({ status: 401 });
  expect(model.doStreamCalls).toHaveLength(0);
});

it("shortens large old results but keeps the ids needed to act on them", async () => {
  const token = await newUser();
  const chat = [said("food"), await reply([said("food")], token, scripted(["search_restaurants", { limit: 10 }], "Here."))];
  const before = toolRuns(chat[1])[0]!.data as { restaurants: Array<{ dishes: Array<{ dish_id: string }> }> };
  const after = toolRuns(compact(chat)[1])[0]!.data as typeof before;
  expect(JSON.stringify(after).length).toBeLessThan(JSON.stringify(before).length / 2);
  expect(after.restaurants[0]!.dishes[0]!.dish_id).toBe(before.restaurants[0]!.dishes[0]!.dish_id);
});

describe("LLM fallback", () => {
  const down = () => new MockLanguageModelV4({ provider: "first", doStream: async () => { throw new Error("quota"); } });

  it("switches to the next model and leaves the failed one alone for a while", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const token = await newUser();
    const [first, second] = [down(), scripted("Hello.", "Again.")];
    const model = withFallback([first, second]);
    expect(messageText(await reply([said("hi")], token, model))).toBe("Hello.");
    expect(messageText(await reply([said("hi")], token, model))).toBe("Again.");
    expect(first.doStreamCalls).toHaveLength(1);
  });

  it("switches when a provider connects but then stalls or fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const token = await newUser();
    const failing = new MockLanguageModelV4({ doStream: async () => ({ stream: simulateReadableStream({ chunks: [{ type: "stream-start", warnings: [] }, { type: "error", error: new Error("overloaded") }] }) }) });
    expect(messageText(await reply([said("hi")], token, withFallback([failing, scripted("Hello.")])))).toBe("Hello.");
    const stalled = new MockLanguageModelV4({ doStream: async () => ({ stream: new ReadableStream({ start: (c) => { c.enqueue({ type: "stream-start", warnings: [] }); } }) }) });
    const before = Date.now();
    expect(messageText(await reply([said("hi")], token, withFallback([stalled, scripted("Hello.")])))).toBe("Hello.");
    expect(Date.now() - before).toBeLessThan(13_000);
  });

  it("rewrites another provider's steps into what the next one accepts", async () => {
    const prompt = [{ role: "assistant" as const, content: [{ type: "reasoning" as const, text: "hmm" }, { type: "tool-call" as const, toolCallId: "1", toolName: "view_cart", input: {} }] }];
    const sentTo = async (provider: string) => {
      const m = new MockLanguageModelV4({ provider, doStream: async () => ({ stream: simulateReadableStream({ chunks: [] }) }) });
      await withFallback([m]).doStream({ prompt });
      return m.doStreamCalls[0]!.prompt[0]!.content as Array<{ type: string; providerOptions?: unknown }>;
    };
    expect(await sentTo("groq.chat")).toEqual([prompt[0]!.content[1]]);
    expect((await sentTo("gemini.chat"))[0]!.providerOptions).toEqual({ gemini: { thoughtSignature: "skip_thought_signature_validator" } });
  });

  it("skips providers without a key and rejects unknown ones", () => {
    expect(modelFromEnv({ LLM_CHAIN: "azure:a,groq:openai/b", GROQ_API_KEY: "k" })).toMatchObject({ modelId: "openai/b" });
    expect(() => modelFromEnv({ LLM_CHAIN: "groq:b" })).toThrow(/No LLM/);
    expect(() => modelFromEnv({ LLM_CHAIN: "nope:b" })).toThrow(/not provider:model/);
  });
});
