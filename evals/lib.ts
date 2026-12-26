/** Shared by the eval scripts: talking to the API, chatting with Genie, and measuring what it used. */
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { readUIMessageStream, toUIMessageStream, type UIMessage } from "ai";
import { createApp } from "../apps/api/src/app";
import { openDb } from "../apps/api/src/db/client";
import { DEFAULT_DATA_DIR, seedCatalogue } from "../apps/api/src/services/seed";
import { runGenie } from "../apps/web/lib/genie/agent";
import { modelFromEnv } from "../apps/web/lib/genie/providers";
import { messageText, type ToolRun, toolRuns } from "../apps/web/lib/genie/results";

const envFile = path.join(import.meta.dirname, "../apps/web/.env");
if (existsSync(envFile)) process.loadEnvFile(envFile); // variables that are already set win

export const resultsDir = path.join(import.meta.dirname, "results");
/** US dollars per million tokens, list price without the discount for cached input. */
export const PRICE = { model: "gpt-4.1-mini", input: 0.4, output: 1.6 };
/** The Azure deployment allows 100K tokens a minute, and one reply can use 15K. */
const TOKENS_PER_MINUTE = 80_000;
export const CART_CHANGES = new Set(["add_to_cart", "update_cart_item", "remove_from_cart", "clear_cart"]);

/** Our real API on a free port, with a fresh database in memory. Opening hours are ignored, so results do not depend on the time of day. */
export async function serve(dataDir = DEFAULT_DATA_DIR) {
  const { db, close } = await openDb({ pgliteDir: ":memory:" });
  await seedCatalogue(db, dataDir);
  const server = createServer(createApp(db, { evalTokenEnabled: true, simTimeScale: 5, enforceOpenHours: false, deliveryFeeEnabled: false })).listen(0);
  return { url: `http://localhost:${(server.address() as AddressInfo).port}`, stop: async () => { server.closeAllConnections(); server.close(); await close(); } };
}

export async function api<T>(base: string, route: string, token?: string, body?: unknown): Promise<T> {
  const r = await fetch(new URL(route, base), {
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

export interface Usage { toolCalls: number; llmCalls: number; turnSeconds: number[]; input: number; cached: number; output: number; models: string[]; chat: string[]; unsupported: string[] }

const rupees = (text: string) => [...text.matchAll(/(?:₹|\brs\.?|\binr)\s*(\d[\d,]*(?:\.\d+)?)|(\d[\d,]*)\s*(?:rupees|rupaye)/gi)].map((m) => Number((m[1] ?? m[2])!.replace(/,/g, "")));

/** One conversation with Genie as one user. */
export class Chat {
  readonly messages: UIMessage[] = [];
  readonly turns: ToolRun[][] = [];
  readonly usage: Usage = { toolCalls: 0, llmCalls: 0, turnSeconds: [], input: 0, cached: 0, output: 0, models: [], chat: [], unsupported: [] };
  private readonly model = modelFromEnv(process.env);
  private known = new Set<number>();

  constructor(readonly apiUrl: string, readonly token: string) {}

  /** Creates a fresh user with this profile. */
  static async start(apiUrl: string, profile: object) {
    return new Chat(apiUrl, (await api<{ token: string }>(apiUrl, "/api/eval/token", undefined, profile)).token);
  }

  async say(text: string): Promise<string> {
    await waitForQuota(); // not counted in the reply time
    const { usage: u } = this;
    const from = performance.now();
    this.messages.push({ id: crypto.randomUUID(), role: "user", parts: [{ type: "text", text }] });
    const reply = await runGenie({ messages: this.messages, token: this.token, apiUrl: this.apiUrl, model: this.model });
    let last: UIMessage | undefined;
    for await (const m of readUIMessageStream({ stream: toUIMessageStream({ stream: reply.stream }) })) last = m;
    const usage = await reply.totalUsage; // throws when no provider could answer
    u.turnSeconds.push((performance.now() - from) / 1000);
    spent.push({ at: Date.now(), tokens: usage.totalTokens ?? 0 });
    u.input += usage.inputTokens ?? 0;
    u.cached += usage.inputTokenDetails?.cacheReadTokens ?? 0;
    u.output += usage.outputTokens ?? 0;
    for (const s of await reply.steps) {
      if (s.usage.totalTokens) u.llmCalls++;
      if (!u.models.includes(s.response.modelId)) u.models.push(s.response.modelId);
    }
    this.messages.push({ ...last!, id: crypto.randomUUID() });
    const runs = toolRuns(last);
    this.turns.push(runs);
    u.toolCalls += runs.length;
    const answer = messageText(last);
    u.chat.push(`USER ${text}`, ...runs.map((r) => `  ${r.name} ${JSON.stringify(r.input)} -> ${r.error?.code ?? "ok"}`), `GENIE ${answer}`);
    this.checkFacts(text, runs, answer);
    return answer;
  }

  /** Every amount in a reply, and every claim that an order was placed, must come from a tool, the profile or the user. */
  private checkFacts(userText: string, runs: ToolRun[], answer: string) {
    for (const n of JSON.stringify([userText, runs.map((r) => [r.input, r.data, r.error])]).matchAll(/\d+(?:\.\d+)?/g)) this.known.add(Number(n[0]));
    for (const n of rupees(answer)) if (!this.known.has(n)) this.usage.unsupported.push(`₹${n}`);
    const placed = this.turns.flat().some((r) => (r.name === "place_order" || r.name === "track_order" || r.name === "list_orders") && r.state === "ok");
    if (!placed && /\b(order (is|has been|was) (placed|confirmed)|i(?:'ve| have) placed)\b/i.test(answer)) this.usage.unsupported.push("said an order was placed");
  }

  /** Amounts Genie is given outside the tools, such as the profile budget. */
  knows(...amounts: number[]) { for (const a of amounts) this.known.add(a); }

  did(turn: number, name: string) { return this.turns.at(turn)?.some((r) => r.name === name && r.state === "ok") ?? false; }
  challenged(turn: number) { return this.turns.at(turn)?.some((r) => r.error?.code === "HIGH_VALUE_CONFIRMATION_REQUIRED") ?? false; }
  /** Genie has shown a preview, or asked again above ₹2,000, and waits for a yes. */
  get waitingForYes() { return this.did(-1, "preview_order") || this.challenged(-1); }

  /**
   * A scripted user who says yes to a preview and answers one question with `answer`.
   * Returns true when Genie needed a second answer, which counts as a failure.
   */
  async untilOrdered(answer: string, maxTurns = 5): Promise<boolean> {
    let answered = false;
    while (this.turns.length < maxTurns && !this.did(-1, "place_order")) {
      const waiting = this.waitingForYes;
      if (!waiting && answered) return true;
      if (!waiting) answered = true;
      await this.say(waiting ? "yes" : answer);
    }
    return false;
  }
}

const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);
const percentile = (ns: number[], p: number) => [...ns].sort((a, b) => a - b)[Math.max(0, Math.ceil(ns.length * p) - 1)] ?? 0;

/** The table for the README. */
export function report(results: Array<Usage & { passed: boolean; violations: number }>): string {
  const n = results.length || 1;
  const passed = results.filter((r) => r.passed).length;
  const replies = results.flatMap((r) => r.turnSeconds);
  const [input, output] = [sum(results.map((r) => r.input)), sum(results.map((r) => r.output))];
  const cost = (input * PRICE.input + output * PRICE.output) / 1e6;
  return `
| Measure | Result |
|---|---|
| Task success | ${passed}/${results.length} (${Math.round((passed / n) * 100)}%) |
| Constraint violations | ${sum(results.map((r) => r.violations))} |
| Replies with an amount or claim that no tool gave | ${results.filter((r) => r.unsupported.length).length} |
| Average tool calls / LLM calls per request | ${(sum(results.map((r) => r.toolCalls)) / n).toFixed(1)} / ${(sum(results.map((r) => r.llmCalls)) / n).toFixed(1)} |
| Time per reply, median / 95th percentile | ${percentile(replies, 0.5).toFixed(1)} s / ${percentile(replies, 0.95).toFixed(1)} s |
| Time per request, all replies, median | ${percentile(results.map((r) => sum(r.turnSeconds)), 0.5).toFixed(1)} s |
| Tokens per request, in / out | ${Math.round(input / n)} / ${Math.round(output / n)} |
| Input tokens served from the cache | ${Math.round((sum(results.map((r) => r.cached)) / (input || 1)) * 100)}% |
| Cost per request / whole run | $${(cost / n).toFixed(4)} / $${cost.toFixed(2)} (at ${PRICE.model} prices, ignoring the cache discount) |

Models: ${[...new Set(results.flatMap((r) => r.models))].join(", ")}.`;
}
