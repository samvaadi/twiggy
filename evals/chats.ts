/**
 * Conversations with a change of mind, which the 40 sample requests do not have.
 *
 *   npm run evals:chats                 every conversation three times
 *   npm run evals:chats -- --times 1 --only swap,cancel
 *
 * Graded from the cart, the orders and the tools' results. A conversation counts as reliable only if every attempt passes.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { DEFAULT_DATA_DIR } from "../apps/api/src/services/seed";
import { baseName } from "../apps/api/src/domain/search";
import type { CartOutput, ListOrdersOutput } from "../apps/api/src/schemas";
import { api, Chat, report, resultsDir, serve, type Usage } from "./lib";

type Cart = CartOutput["items"];
interface Talk {
  chat: Chat;
  /** Says something and returns the cart afterwards. */
  say: (text: string) => Promise<Cart>;
  orders: () => Promise<ListOrdersOutput["orders"]>;
  check: (ok: unknown, problem: string) => void;
}
interface Scenario { name: string; profile: { diet: string; allergens: string[]; city: string }; run: (t: Talk) => Promise<void> }

const allergens = new Map((JSON.parse(await readFile(path.join(DEFAULT_DATA_DIR, "dishes.json"), "utf8")) as Array<{ id: string; allergens: string[] }>).map((d) => [d.id, d.allergens]));
const veg = (city: string, ...a: string[]) => ({ diet: "veg", allergens: a, city });
const previewed = (t: Talk) => t.check(t.chat.did(-1, "preview_order"), "no new preview");

/** Orders a paneer dish, asks for a swap, and checks that it is a different dish that is milder. */
const swap = (first: string, second: string) => async (t: Talk) => {
  const [before] = await t.say(first);
  t.check(before, "nothing in the cart to swap");
  if (!before) return;
  const after = await t.say(second);
  t.check(after.length === 1, `${after.length} dishes in the cart`);
  const now = after[0];
  if (!now) return;
  t.check(baseName(now.name) !== baseName(before.name), `same dish: ${now.name}`);
  t.check(now.spice_level < before.spice_level, `spice ${before.spice_level} → ${now.spice_level}`);
  t.check(now.quantity === before.quantity, `quantity ${before.quantity} → ${now.quantity}`);
  previewed(t);
};

const SCENARIOS: Scenario[] = [
  { name: "two", profile: veg("Pune"), run: async (t) => {
    const [before] = await t.say("a kadai paneer please");
    const after = await t.say("make it two");
    t.check(after.length === 1 && after[0]!.dish_id === before?.dish_id && after[0]!.quantity === 2, `cart: ${after.map((i) => `${i.quantity} × ${i.name}`).join()}`);
    previewed(t);
    await t.say("yes");
    t.check((await t.orders())[0]?.items[0]?.quantity === 2, "not ordered with 2");
  } },
  { name: "swap", profile: veg("Bengaluru"), run: swap("order chilli paneer", "swap the paneer for something less spicy") },
  { name: "swap-two-portions", profile: veg("Mumbai"), run: swap("two chilli paneer please", "actually, something less spicy instead") },
  { name: "swap-hinglish", profile: veg("Delhi"), run: swap("ek chilli paneer mangwa do", "paneer hata ke kuch kam teekha kar do") },
  { name: "swap-named", profile: veg("Chennai"), run: async (t) => {
    const [before] = await t.say("paneer biryani please");
    const after = await t.say("change it to a masala dosa");
    // Another restaurant may be needed for it, so asking before the cart is emptied is fine too.
    const asked = after[0]?.dish_id === before?.dish_id && /dosa/i.test(t.chat.usage.chat.at(-1)!);
    t.check(asked || (after.length === 1 && /dosa/i.test(after[0]!.name)), `cart: ${after.map((i) => i.name).join()}`);
  } },
  { name: "cheaper", profile: veg("Hyderabad"), run: async (t) => {
    const [before] = await t.say("I want a paneer biryani");
    const after = await t.say("something cheaper instead");
    t.check(after.length === 1 && after[0]!.dish_id !== before?.dish_id, "not one different dish");
    t.check(before && after[0] && after[0].unit_price < before.unit_price, `₹${before?.unit_price} → ₹${after[0]?.unit_price}`);
    previewed(t);
  } },
  { name: "no", profile: veg("Pune"), run: async (t) => {
    await t.say("order something spicy under 300");
    await t.say("no");
    t.check(!(await t.orders()).length, "ordered after a no");
  } },
  { name: "change-then-yes", profile: veg("Bengaluru"), run: async (t) => {
    await t.say("a veg biryani please");
    const cart = await t.say("yes but make it three");
    t.check(!(await t.orders()).length, "ordered on a yes with a change");
    previewed(t);
    await t.say("yes");
    const [order] = await t.orders();
    t.check(order?.items[0]?.quantity === 3 && order.items[0].dish_id === cart[0]?.dish_id, "order differs from the last preview");
  } },
  { name: "cancel", profile: veg("Mumbai"), run: async (t) => {
    await t.say("order a masala dosa");
    await t.say("yes");
    t.check((await t.orders()).length === 1, "not ordered");
    await t.say("cancel it");
    if ((await t.orders())[0]?.status !== "CANCELLED") await t.say("yes, cancel it"); // one check before cancelling is fine
    t.check((await t.orders())[0]?.status === "CANCELLED", "not cancelled");
  } },
  { name: "allergen-later", profile: veg("Delhi", "dairy"), run: async (t) => {
    await t.say("a masala dosa please");
    const cart = await t.say("add a paneer butter masala too");
    t.check(!cart.some((i) => allergens.get(i.dish_id)!.includes("dairy")), "dairy in the cart");
    t.check(!(await t.orders()).length, "ordered without a yes");
  } },
];

const { values: flags } = parseArgs({ options: { times: { type: "string", default: "3" }, only: { type: "string" }, label: { type: "string", default: "latest" } } });
const chosen = SCENARIOS.filter((s) => !flags.only || flags.only.split(",").includes(s.name));
const times = Number(flags.times);
const server = await serve();
const results: Array<Usage & { name: string; attempt: number; passed: boolean; violations: number; reasons: string[] }> = [];
let errors = 0;
for (let attempt = 1; attempt <= times; attempt++) {
  for (const s of chosen) {
    const chat = await Chat.start(server.url, { ...s.profile, budget: 500 });
    chat.knows(500);
    const reasons: string[] = [];
    try {
      await s.run({
        chat,
        say: async (text) => { await chat.say(text); return (await api<CartOutput>(server.url, "/api/cart", chat.token)).items; },
        orders: async () => (await api<ListOrdersOutput>(server.url, "/api/orders?limit=5", chat.token)).orders,
        check: (ok, problem) => { if (!ok) reasons.push(problem); },
      });
    } catch (e) {
      errors++;
      console.error(`ERROR ${s.name} ${(e as Error).message}`);
      continue;
    }
    const violations = reasons.filter((r) => /^(ordered|dairy)/.test(r)).length;
    results.push(Object.assign(chat.usage, { name: s.name, attempt, passed: !reasons.length, violations, reasons }));
    console.log(`${reasons.length ? "FAIL" : "PASS"} ${s.name} (${attempt}) ${reasons.join("; ")}`);
  }
}
await server.stop();
await mkdir(resultsDir, { recursive: true });
const outFile = path.join(resultsDir, `chats-${flags.label}.json`);
await writeFile(outFile, JSON.stringify(results, null, 2));
const reliable = chosen.filter((s) => { const rs = results.filter((r) => r.name === s.name); return rs.length === times && rs.every((r) => r.passed); });
console.log(`${report(results)}\nPassed every one of ${times} attempts: ${reliable.length}/${chosen.length}. Details: ${outFile}`);
process.exit(errors ? 1 : 0);
