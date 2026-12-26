/**
 * Genie's agent loop: our MCP server's tools, one LLM, and the confirmation gate.
 * It does not depend on Next.js, so the evals can run exactly what users get.
 */
import { createMCPClient, type ListToolsResult, type MCPClient } from "@ai-sdk/mcp";
import { convertToModelMessages, isStepCount, streamText, type ToolSet, type UIMessage } from "ai";
import type { CartOutput, ListOrdersOutput } from "../../../api/src/schemas";
import { dishIdeas, mealAt } from "./daytime";
import { favouriteFor, lastOrder, usualOrder } from "./favourites";
import { replyLanguage } from "./language";
import { NamedDishes } from "./named";
import { owesPreview, readTurn } from "./policy";
import { buildInstructions, type Profile } from "./prompt";
import { type Model, withoutForcedCalls } from "./providers";
import { messageText, readOutput, type ToolOutput } from "./results";
import { readSwap } from "./swap";
import { wrapTools } from "./tools";

const MAX_STEPS = 12;
const MAX_MESSAGES = 40;
/** Older tool results above this size are cut down to what a later turn can still need. */
const BIG_RESULT = 1500;
const HANDSHAKE_TTL_MS = 10 * 60_000;

export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export interface GenieOptions { messages: UIMessage[]; token: string; apiUrl: string; model: Model; abortSignal?: AbortSignal; /** For tests. */ now?: Date }

/** The tool list is the same for every user, so it is fetched once per server and reused. */
interface Handshake { at: number; init: MCPClient["initializeResult"]; tools: ListToolsResult }
const handshakes = new Map<string, Handshake>();

async function connect(apiUrl: string, token: string) {
  const known = handshakes.get(apiUrl);
  const fresh = known && Date.now() - known.at < HANDSHAKE_TTL_MS ? known : undefined;
  const client = await createMCPClient({
    clientName: "twiggy-genie",
    protocolVersionDiscovery: false,
    initialInitializeResult: fresh?.init,
    transport: { type: "http", url: new URL("/mcp", apiUrl).href, headers: { Authorization: `Bearer ${token}` }, redirect: "error" },
  });
  if (fresh) return { client, ...fresh };
  const loaded = { at: Date.now(), init: client.initializeResult, tools: await client.listTools() };
  handshakes.set(apiUrl, loaded);
  return { client, ...loaded };
}

async function get<T>(apiUrl: string, path: string, token: string): Promise<T> {
  const r = await fetch(new URL(path, apiUrl), { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
  if (!r.ok) throw new ApiError(r.status === 401 ? "Please log in again." : "Twiggy's server is not answering.", r.status);
  return r.json() as Promise<T>;
}

/** Keeps ids, names, prices and messages from a tool result, and drops the rest. */
export function shorten(json: string): string {
  const keep = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(keep);
    if (typeof v !== "object" || v === null) return v;
    return Object.fromEntries(Object.entries(v).flatMap(([k, x]) => {
      if (typeof x !== "object") return /_id$|^(name|price|spice_level|quantity|total|status|code|message)$/.test(k) ? [[k, x]] : [];
      const listOfWords = Array.isArray(x) && typeof x[0] !== "object";
      return x === null || listOfWords || k === "applied_filters" ? [] : [[k, keep(x)]];
    }));
  };
  try {
    return JSON.stringify(keep(JSON.parse(json)));
  } catch {
    return json;
  }
}

/** Recent messages only, starting at a user message, with large results from earlier turns shortened. */
export function compact(messages: UIMessage[]): UIMessage[] {
  let recent = messages.slice(-MAX_MESSAGES);
  recent = recent.slice(Math.max(0, recent.findIndex((m) => m.role === "user")));
  return recent.map((m) => ({
    ...m,
    parts: m.parts.map((p) => {
      if (p.type !== "dynamic-tool" || p.state !== "output-available") return p;
      const out = p.output as ToolOutput;
      if (!Array.isArray(out?.content)) return p;
      return { ...p, output: { ...out, content: out.content.map((c) => (c.text && c.text.length > BIG_RESULT ? { ...c, text: shorten(c.text) } : c)) } };
    }),
  }));
}

export async function runGenie({ messages, token, apiUrl, model, abortSignal, now = new Date() }: GenieOptions) {
  // These reject a bad token before anything is spent on an LLM. The cart is read every turn because the user can
  // also change it in the cart panel, which the chat history does not show.
  const turn = readTurn(messages);
  const userText = messageText(messages.at(-1));
  const meal = turn.meal ?? mealAt(now);
  const [{ profile }, cart, past, mcp] = await Promise.all([
    get<{ profile: Profile }>(apiUrl, "/api/me", token), get<CartOutput>(apiUrl, "/api/cart", token),
    turn.usual || turn.suggest ? get<ListOrdersOutput>(apiUrl, "/api/orders?limit=20", token) : null,
    connect(apiUrl, token).catch((e: unknown) => e as Error),
  ]);
  if (mcp instanceof Error) throw new ApiError(`Could not load Twiggy's tools: ${mcp.message}`, 502);
  const { client, init, tools: definitions } = mcp;
  const close = () => { client.close().catch(() => {}); };

  const orders = past?.orders ?? [];
  const favourite = turn.usual === "last" ? lastOrder(orders) : turn.usual ? usualOrder(orders)
    : turn.suggest && !turn.somethingNew ? favouriteFor(meal, orders, now) : null;
  const swap = turn.approved || !cart.restaurant ? null : readSwap(userText, cart.items);
  const ideas = !swap && (turn.meal || turn.suggest) ? dishIdeas(meal, userText) : [];
  const named = new NamedDishes(userText, turn.request, cart.restaurant?.restaurant_id);
  const tools = wrapTools(client.toolsFromDefinitions(definitions) as ToolSet, {
    approved: turn.approved, ideas, userText, named, swap: swap && { wanted: swap, restaurantId: cart.restaurant!.restaurant_id },
  });
  const withoutPlacing = Object.keys(tools).filter((t) => t !== "place_order");
  // The forced calls below whose arguments code knows. Only the LLM can choose a dish, so add_to_cart is not one of them.
  const known = {
    preview_order: {},
    ...(turn.approved && { place_order: { confirmation_id: turn.approved.confirmationId } }),
    ...(swap && { get_menu: { restaurant_id: cart.restaurant!.restaurant_id } }),
  };
  try {
    return streamText({
      model: withoutForcedCalls(model, known), tools, abortSignal,
      instructions: buildInstructions(profile, cart, init.instructions, turn, now, replyLanguage(messages), favourite, swap),
      messages: await convertToModelMessages(compact(messages), { tools, ignoreIncompleteToolCalls: true }),
      temperature: 0,
      maxRetries: 1,
      timeout: { chunkMs: 20_000 }, // a reply that stalls halfway ends with an error instead of hanging
      stopWhen: isStepCount(MAX_STEPS),
      prepareStep: ({ stepNumber, steps }) => {
        // After a clear yes the first step is place_order, once.
        if (turn.approved && stepNumber === 0) return { toolChoice: { type: "tool", toolName: "place_order" } };
        if (swap && stepNumber === 0) return { activeTools: withoutPlacing, toolChoice: { type: "tool", toolName: "get_menu" } };
        // A changed cart must be previewed at once; Genie can still change more and preview again. So must a cart
        // the user is asking about before agreeing, because a yes only counts for the preview in the last reply.
        const runs = steps.flatMap((s) => s.toolResults.map((r) => ({ name: r.toolName, ...readOutput(r.output) })));
        // The server wants the second yes above ₹2,000. A new preview now would start the whole confirmation again.
        if (runs.at(-1)?.error?.code === "HIGH_VALUE_CONFIRMATION_REQUIRED") return { activeTools: withoutPlacing, toolChoice: "none" };
        // "Something milder" leaves the choice to Genie, but it tended to list the options and ask which one.
        if (swap && (swap.milder || swap.cheaper) && stepNumber === 1 && (runs[0]?.data?.dishes as unknown[] | undefined)?.length) {
          return { activeTools: withoutPlacing, toolChoice: { type: "tool", toolName: "add_to_cart" } };
        }
        const mustPreview = owesPreview(runs) || (stepNumber === 0 && turn.previewFirst);
        // A dish the user named is still missing, and the restaurant in the cart has it.
        const changed = swap ? undefined : runs.findLast((r) => r.name === "add_to_cart" && r.state === "ok")?.data as CartOutput | undefined;
        if (changed && named.mustAdd(changed)) return { activeTools: withoutPlacing, toolChoice: { type: "tool", toolName: "add_to_cart" } };
        if (stepNumber === 0 && !mustPreview) {
          if (turn.agreedChange) return { activeTools: withoutPlacing, toolChoice: "required" };
          // Otherwise the model may answer from the chat ("eat the dosa you ordered") or forget what the usual is.
          if (favourite && !cart.items.length) return { activeTools: withoutPlacing, toolChoice: { type: "tool", toolName: "add_to_cart" } };
          if (turn.offered.length && !cart.items.length) return { activeTools: withoutPlacing, toolChoice: { type: "tool", toolName: "add_to_cart" } };
          if (turn.suggest && !turn.usual && !favourite) return { activeTools: withoutPlacing, toolChoice: { type: "tool", toolName: "search_restaurants" } };
        }
        return { activeTools: withoutPlacing, toolChoice: mustPreview ? { type: "tool", toolName: "preview_order" } : "auto" };
      },
      onEnd: close, onAbort: close,
      onError: ({ error }) => { console.error(`Genie failed: ${error instanceof Error ? error.message : String(error)}`); close(); },
    });
  } catch (e) {
    close();
    throw e;
  }
}
