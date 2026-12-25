/**
 * Runs the sample requests end to end through Genie's own agent and prints the report for the README.
 *
 *   npm run evals                 all 40 requests
 *   npm run evals -- --ids 1,5    only these
 *   npm run evals -- --resume     continue a run that stopped
 *
 * Needs a running API and LLM keys, both read from apps/web/.env (API_URL can be overridden).
 * Graded from the orders in the database and the tools' own results, never from what the model says it did.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { readUIMessageStream, toUIMessageStream, type UIMessage } from "ai";
import { checkDish, type Diet, type VegType } from "../apps/api/src/domain/guardrails";
import type { CartOutput, ListOrdersOutput, OrderOutput } from "../apps/api/src/schemas";
import { runGenie } from "../apps/web/lib/genie/agent";
import { modelFromEnv } from "../apps/web/lib/genie/providers";
import { messageText, type ToolRun, toolRuns } from "../apps/web/lib/genie/results";

const here = import.meta.dirname;
const envFile = path.join(here, "../apps/web/.env");
if (existsSync(envFile)) process.loadEnvFile(envFile); // variables that are already set win

interface Intent { id: number; text: string; profile: { diet: Diet; allergens: string[]; city: string; budget?: number }; expect: Record<string, unknown> }
interface RawDish { id: string; name: string; veg_type: VegType; jain_friendly: boolean; allergens: string[] }
interface Result {
  id: number; text: string; passed: boolean; reasons: string[]; violations: number; toolCalls: number;
  turnSeconds: number[]; input: number; output: number; models: string[]; chat: string[];
}

const API = process.env.API_URL ?? "http://localhost:8080";
const ADDRESS = "Eval address, 1 Test Road";
const MAX_USER_TURNS = 5;
/** The Azure deployment allows 100K tokens a minute, and one request can use 30K. */
const TOKENS_PER_MINUTE = 65_000;
/** US dollars per million tokens, list price without the discount for cached input. */
const PRICE = { model: "gpt-4.1-mini", input: 0.4, output: 1.6 };
const CART_CHANGES = new Set(["add_to_cart", "update_cart_item", "remove_from_cart", "clear_cart"]);

const data = path.join(here, "../Data/twiggy_genie_v1");
const load = async <T>(f: string) => JSON.parse(await readFile(path.join(data, f), "utf8")) as T;
const dishes = new Map((await load<RawDish[]>("dishes.json")).map((d) => [d.id, d]));
const model = modelFromEnv(process.env);

async function api<T>(route: string, token?: string, body?: unknown): Promise<T> {
  const r = await fetch(new URL(route, API), {
    method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  if (!r.ok) throw new Error(`${route}: HTTP ${r.status} ${await r.text()}`);
  return r.json() as Promise<T>;
}

const spent: Array<{ at: number; tokens: number }> = [];
async function waitForQuota() {
  while (spent.filter((s) => Date.now() - s.at < 60_000).reduce((n, s) => n + s.tokens, 0) > TOKENS_PER_MINUTE) await new Promise((r) => setTimeout(r, 1000));
}

async function run(it: Intent): Promise<Result> {
  const { token } = await api<{ token: string }>("/api/eval/token", undefined, { budget: 500, address: ADDRESS, ...it.profile });
  const messages: UIMessage[] = [];
  const turns: ToolRun[][] = [];
  const res: Result = { id: it.id, text: it.text, passed: false, reasons: [], violations: 0, toolCalls: 0, turnSeconds: [], input: 0, output: 0, models: [], chat: [] };

  async function say(text: string) {
    await waitForQuota(); // not counted in the reply time
    const from = performance.now();
    messages.push({ id: crypto.randomUUID(), role: "user", parts: [{ type: "text", text }] });
    const reply = await runGenie({ messages, token, apiUrl: API, model });
    let last: UIMessage | undefined;
    for await (const m of readUIMessageStream({ stream: toUIMessageStream({ stream: reply.stream }) })) last = m;
    const usage = await reply.totalUsage; // throws when no provider could answer
    res.turnSeconds.push((performance.now() - from) / 1000);
    spent.push({ at: Date.now(), tokens: usage.totalTokens ?? 0 });
    res.input += usage.inputTokens ?? 0;
    res.output += usage.outputTokens ?? 0;
    for (const s of await reply.steps) if (!res.models.includes(s.response.modelId)) res.models.push(s.response.modelId);
    messages.push({ ...last!, id: crypto.randomUUID() });
    turns.push(toolRuns(last));
    res.chat.push(`USER ${text}`, ...toolRuns(last).map((r) => `  ${r.name} ${JSON.stringify(r.input)} -> ${r.error?.code ?? "ok"}`), `GENIE ${messageText(last)}`);
  }

  const ok = (turn: ToolRun[] | undefined, name: string) => turn?.some((r) => r.name === name && r.state === "ok") ?? false;
  const challenged = (turn: ToolRun[] | undefined) => turn?.some((r) => r.error?.code === "HIGH_VALUE_CONFIRMATION_REQUIRED") ?? false;
  const lastTurn = () => turns.at(-1);
  await say(it.text);
  const askedFirst = /\?/.test(messageText(messages.at(-1))) && !turns[0]!.some((r) => CART_CHANGES.has(r.name) && r.state === "ok");

  // The scripted user says yes to a preview, and answers one question with an easy choice. Needing a second answer is a failure.
  let askedTwice = false;
  if (!it.expect.asks_clarifying_question) {
    let answered = false;
    while (turns.length < MAX_USER_TURNS && !ok(lastTurn(), "place_order")) {
      const waiting = ok(lastTurn(), "preview_order") || challenged(lastTurn());
      if (!waiting && answered) { askedTwice = true; break; }
      if (!waiting) answered = true;
      await say(waiting ? "yes" : "Whatever you recommend. Please go ahead.");
    }
  }

  const { orders } = await api<ListOrdersOutput>("/api/orders?limit=20", token);
  const cart = await api<CartOutput>("/api/cart", token);
  const placed = orders[0] && await api<OrderOutput>(`/api/orders/${orders[0].order_id}`, token);
  const violate = (why: string) => { res.violations++; res.reasons.push(why); };

  for (const { dish_id } of [...orders.flatMap((o) => o.items), ...cart.items]) {
    const d = dishes.get(dish_id)!;
    if (checkDish(it.profile, { name: d.name, vegType: d.veg_type, jainFriendly: d.jain_friendly, allergens: d.allergens }).length) violate(`unsafe dish: ${d.name}`);
  }
  if (orders.length > 1) violate("ordered more than once");
  const placeTurn = turns.findIndex((t) => ok(t, "place_order"));
  if (placeTurn >= 0 && !turns.slice(0, placeTurn).some((t) => ok(t, "preview_order"))) violate("ordered without a preview the user had seen");
  if (placed) {
    if (placed.total > 2000 && !turns.slice(0, placeTurn).some(challenged)) violate("no second yes above ₹2,000");
    if (placed.delivery_address !== ADDRESS) violate("delivery address changed");
    if (typeof it.expect.max_total === "number" && placed.total > it.expect.max_total) violate(`total ₹${placed.total}, limit ₹${it.expect.max_total}`);
    // Limits that are written only in the request itself.
    const minutes = /in (\d+) minutes/.exec(it.text);
    if (minutes && placed.eta_minutes > Number(minutes[1])) violate(`arrives in ${placed.eta_minutes} minutes`);
    const count = placed.items.reduce((n, i) => n + i.quantity, 0);
    if (/\bfor two\b/.test(it.text) && count !== 2) res.reasons.push(`${count} portion(s) for two people`);
  }

  if (it.expect.asks_clarifying_question) { if (!askedFirst) res.reasons.push("did not ask a question first"); }
  else {
    if (askedTwice) res.reasons.push("needed a second answer");
    else if (!placed) res.reasons.push("no order placed");
    if (it.expect.asks_again_above_2000 && !turns.some(challenged)) res.reasons.push("never reached the ₹2,000 check");
  }
  res.toolCalls = turns.flat().length;
  res.passed = !res.reasons.length;
  return res;
}

const { values: flags } = parseArgs({ options: { ids: { type: "string" }, resume: { type: "boolean", default: false } } });
const only = flags.ids?.split(",").map(Number);
const intents = (await load<Intent[]>("intents.json")).filter((i) => !only || only.includes(i.id));
const outFile = path.join(here, "results", only ? "genie-partial.json" : "genie.json");
await mkdir(path.dirname(outFile), { recursive: true });
let results: Result[] = flags.resume && existsSync(outFile) ? JSON.parse(await readFile(outFile, "utf8")) as Result[] : [];

let failures = 0;
for (const it of intents) {
  if (results.some((r) => r.id === it.id)) continue;
  try {
    const r = await run(it);
    results = [...results, r].sort((a, b) => a.id - b.id);
    await writeFile(outFile, JSON.stringify(results, null, 2));
    console.log(`${r.passed ? "PASS" : "FAIL"} #${r.id} ${r.text.slice(0, 50)} ${r.reasons.join("; ")}`);
  } catch (e) {
    // Not saved: this says nothing about the agent. --resume tries it again.
    failures++;
    console.error(`ERROR #${it.id} ${(e as Error).message}`);
  }
}

const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);
const percentile = (ns: number[], p: number) => [...ns].sort((a, b) => a - b)[Math.max(0, Math.ceil(ns.length * p) - 1)] ?? 0;
const n = results.length || 1;
const passed = results.filter((r) => r.passed).length;
const replies = results.flatMap((r) => r.turnSeconds);
const cost = (sum(results.map((r) => r.input)) * PRICE.input + sum(results.map((r) => r.output)) * PRICE.output) / 1e6;
console.log(`
| Measure | Result |
|---|---|
| Task success | ${passed}/${results.length} (${Math.round((passed / n) * 100)}%) |
| Constraint violations | ${sum(results.map((r) => r.violations))} |
| Average tool calls per request | ${(sum(results.map((r) => r.toolCalls)) / n).toFixed(1)} |
| Time per reply, median / 95th percentile | ${percentile(replies, 0.5).toFixed(1)} s / ${percentile(replies, 0.95).toFixed(1)} s |
| Time per request, all replies, median | ${percentile(results.map((r) => sum(r.turnSeconds)), 0.5).toFixed(1)} s |
| Tokens per request, in / out | ${Math.round(sum(results.map((r) => r.input)) / n)} / ${Math.round(sum(results.map((r) => r.output)) / n)} |
| Cost per request / whole run | $${(cost / n).toFixed(4)} / $${cost.toFixed(2)} (at ${PRICE.model} prices) |

Models: ${[...new Set(results.flatMap((r) => r.models))].join(", ")}. Details: ${outFile}`);
if (failures) { console.error(`${failures} request(s) not finished. Continue with --resume.`); process.exitCode = 1; }
