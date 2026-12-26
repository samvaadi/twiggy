/**
 * Genie's agent loop: our MCP server's tools, one LLM, and the confirmation gate.
 * It does not depend on Next.js, so the evals can run exactly what users get.
 */
import { createMCPClient, type ListToolsResult, type MCPClient } from "@ai-sdk/mcp";
import { convertToModelMessages, isStepCount, streamText, type ToolSet, type UIMessage } from "ai";
import type { CartOutput } from "../../../api/src/schemas";
import { replyLanguage } from "./language";
import { owesPreview, type Pending, readTurn } from "./policy";
import { buildInstructions, type Profile } from "./prompt";
import type { Model } from "./providers";
import { readOutput, type ToolOutput } from "./results";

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

/**
 * Times every call, and gives place_order the confirmation the user agreed to. The model's own
 * arguments for it are ignored, so it can neither mistype the id nor acknowledge a large total for the user.
 */
function wrapTools(tools: ToolSet, approved: Pending | null): ToolSet {
  return Object.fromEntries(Object.entries(tools).filter(([name]) => name !== "place_order" || approved).map(([name, tool]) => [name, {
    ...tool,
    execute: async (args: unknown, options: Parameters<NonNullable<typeof tool.execute>>[1]) => {
      const started = performance.now();
      const input = name === "place_order" ? { confirmation_id: approved!.confirmationId, ...(approved!.highValue && { high_value_ack: true }) } : args;
      const r = await tool.execute!(input as never, options) as ToolOutput;
      return { content: r.content, ...(r.isError && { isError: true }), ms: Math.round(performance.now() - started) };
    },
  }])) as ToolSet;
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
  const [{ profile }, cart, mcp] = await Promise.all([
    get<{ profile: Profile }>(apiUrl, "/api/me", token), get<CartOutput>(apiUrl, "/api/cart", token),
    connect(apiUrl, token).catch((e: unknown) => e as Error),
  ]);
  if (mcp instanceof Error) throw new ApiError(`Could not load Twiggy's tools: ${mcp.message}`, 502);
  const { client, init, tools: definitions } = mcp;
  const close = () => { client.close().catch(() => {}); };

  const turn = readTurn(messages);
  const tools = wrapTools(client.toolsFromDefinitions(definitions) as ToolSet, turn.approved);
  const withoutPlacing = Object.keys(tools).filter((t) => t !== "place_order");
  try {
    return streamText({
      model, tools, abortSignal,
      instructions: buildInstructions(profile, cart, init.instructions, turn, now, replyLanguage(messages)),
      messages: await convertToModelMessages(compact(messages), { tools, ignoreIncompleteToolCalls: true }),
      temperature: 0,
      maxRetries: 1,
      timeout: { chunkMs: 20_000 }, // a reply that stalls halfway ends with an error instead of hanging
      stopWhen: isStepCount(MAX_STEPS),
      prepareStep: ({ stepNumber, steps }) => {
        // After a clear yes the first step is place_order, once.
        if (turn.approved && stepNumber === 0) return { toolChoice: { type: "tool", toolName: "place_order" } };
        // A changed cart must be previewed at once; Genie can still change more and preview again. So must a cart
        // the user is asking about before agreeing, because a yes only counts for the preview in the last reply.
        const runs = steps.flatMap((s) => s.toolResults.map((r) => ({ name: r.toolName, ...readOutput(r.output) })));
        const mustPreview = owesPreview(runs) || (stepNumber === 0 && turn.previewFirst);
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
