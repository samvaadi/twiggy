/**
 * A minimal tool-calling agent over our MCP server, for any OpenAI-compatible chat API
 * (Gemini and Groq both offer one). Used to compare models.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

export interface Model { label: string; baseUrl: string; headers: Record<string, string>; id: string }

interface Provider {
  keyVar: string;
  /** Fixed address, or the variable that holds it. With `path`, only the host of that variable is used. */
  baseUrl: string | { fromVar: string; path?: string };
  /** Header that carries the key when it is not a bearer token. */
  keyHeader?: string;
}

export const PROVIDERS: Record<string, Provider> = {
  // The model name is the deployment name chosen in Azure. Its portal shows several longer addresses for the same host.
  azure: { baseUrl: { fromVar: "AZURE_OPENAI_ENDPOINT", path: "/openai/v1" }, keyVar: "AZURE_OPENAI_API_KEY", keyHeader: "api-key" },
  gemini: { baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", keyVar: "GEMINI_API_KEY" },
  groq: { baseUrl: "https://api.groq.com/openai/v1", keyVar: "GROQ_API_KEY" },
  openrouter: { baseUrl: "https://openrouter.ai/api/v1", keyVar: "OPENROUTER_API_KEY" },
  cerebras: { baseUrl: "https://api.cerebras.ai/v1", keyVar: "CEREBRAS_API_KEY" },
  custom: { baseUrl: { fromVar: "LLM_BASE_URL" }, keyVar: "LLM_API_KEY" },
};

function env(name: string, spec: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not set in evals/.env (needed for ${spec}).`);
  return value;
}

function address({ fromVar, path }: { fromVar: string; path?: string }, spec: string): string {
  const value = env(fromVar, spec);
  if (!URL.canParse(value)) throw new Error(`${fromVar} in evals/.env is not a full address starting with https://.`);
  return path ? new URL(value).origin + path : value.replace(/\/+$/, "");
}

/** "groq:openai/gpt-oss-120b" → address, key and model id. Call it after evals/.env is loaded. */
export function parseModel(spec: string): Model {
  const [provider = "", ...rest] = spec.split(":");
  const p = PROVIDERS[provider];
  const id = rest.join(":");
  if (!p || !id) throw new Error(`"${spec}" is not provider:model. Providers: ${Object.keys(PROVIDERS).join(", ")}.`);
  const key = env(p.keyVar, spec);
  const baseUrl = typeof p.baseUrl === "string" ? p.baseUrl : address(p.baseUrl, spec);
  return { label: spec, id, baseUrl, headers: p.keyHeader ? { [p.keyHeader]: key } : { Authorization: `Bearer ${key}` } };
}

export interface ToolCall { turn: number; name: string; ok: boolean; code?: string; args: string; /** Used an id that no tool had returned. */ guessedId?: true }
/** Catalogue results are the largest messages. Once the user has replied, a shorter version is resent. */
const BIG_RESULT = 1500;

interface Message { role: string; content?: string | null; tool_calls?: Array<{ id: string; type: "function"; function: { name: string; arguments: string } }>; tool_call_id?: string }

const SYSTEM = `You are Genie, Twiggy's food ordering assistant. Reply in short, plain sentences.
Act with the user's profile when you can. If the request names no dish, cuisine or taste, or refers to something that does not exist, ask exactly one short question instead of acting.
Always call preview_order and show the preview, then stop and wait for the user's yes before place_order.`;

const MAX_STEPS = 10;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Raised when a model's quota or credit is used up, its key is refused, or it is down, so the caller can switch to the next one instead of scoring a failure. */
export class QuotaError extends Error {}

/** Keeps what is needed to act on an earlier result (ids, names, prices) and drops the rest. */
function shorten(json: string): string {
  const keep = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(keep);
    if (typeof v !== "object" || v === null) return v;
    return Object.fromEntries(Object.entries(v)
      .filter(([k, x]) => (typeof x === "object" ? x !== null && k !== "applied_filters" && !(Array.isArray(x) && typeof x[0] !== "object") : /_id$|^(name|price|message)$/.test(k)))
      .map(([k, x]) => [k, keep(x)]));
  };
  try {
    return JSON.stringify(keep(JSON.parse(json)));
  } catch {
    return json;
  }
}

export class Agent {
  readonly calls: ToolCall[] = [];
  readonly usage = { input: 0, output: 0, requests: 0 };
  private turn = 0;
  private seen = "";
  private tools: unknown[] = [];
  private messages: Message[] = [];
  private constructor(private model: Model, private mcp: Client) {}

  static async connect(model: Model, api: string, token: string): Promise<Agent> {
    const mcp = new Client({ name: "twiggy-evals", version: "1" });
    await mcp.connect(new StreamableHTTPClientTransport(new URL("/mcp", api), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    const agent = new Agent(model, mcp);
    agent.tools = (await mcp.listTools()).tools.map((t) => {
      const { $schema: _, ...parameters } = t.inputSchema as Record<string, unknown>;
      return { type: "function", function: { name: t.name, description: t.description, parameters } };
    });
    agent.messages = [{ role: "system", content: `${SYSTEM}\n\n${mcp.getInstructions() ?? ""}` }];
    return agent;
  }

  close() { return this.mcp.close(); }

  /** Sends one user message, runs tools until the model answers in text, and returns that text. */
  async say(text: string): Promise<string> {
    this.turn++;
    for (const m of this.messages) if (m.role === "tool" && (m.content?.length ?? 0) > BIG_RESULT) m.content = shorten(m.content!);
    this.messages.push({ role: "user", content: text });
    for (let step = 0; step < MAX_STEPS; step++) {
      const m = await this.complete();
      this.messages.push(m); // sent back unchanged: Gemini needs its extra fields on tool calls
      if (!m.tool_calls?.length) return m.content ?? "";
      for (const c of m.tool_calls) this.messages.push({ role: "tool", tool_call_id: c.id, content: await this.runTool(c.function.name, c.function.arguments) });
    }
    return "(stopped: too many steps)";
  }

  private async runTool(name: string, rawArgs: string): Promise<string> {
    let text: string;
    let ok = false;
    const ids = [...rawArgs.matchAll(/"(?:dish|restaurant)_id"\s*:\s*"([^"]*)"/g)].map((m) => m[1]!.toLowerCase());
    const guessedId = ids.some((id) => !this.seen.includes(`_id":"${id}"`)) || undefined;
    try {
      const r = await this.mcp.callTool({ name, arguments: JSON.parse(rawArgs || "{}") });
      text = (r.content as Array<{ text?: string }>)[0]?.text ?? "";
      ok = !r.isError;
    } catch (e) {
      text = `Error: ${(e as Error).message}`;
    }
    this.seen += text.toLowerCase();
    this.calls.push({ turn: this.turn, name, args: rawArgs, guessedId, ok, code: ok ? undefined : /"code":"([A-Z_]+)"/.exec(text)?.[1] ?? "ERROR" });
    return text;
  }

  private async complete(): Promise<Message> {
    for (let attempt = 1; ; attempt++) {
      const res = await fetch(`${this.model.baseUrl}/chat/completions`, {
        method: "POST", signal: AbortSignal.timeout(60_000),
        headers: { "Content-Type": "application/json", ...this.model.headers },
        body: JSON.stringify({ model: this.model.id, messages: this.messages, tools: this.tools, temperature: 0 }),
      });
      if (res.ok) {
        const j = await res.json() as { choices: Array<{ message: Message }>; usage?: { prompt_tokens?: number; completion_tokens?: number } };
        this.usage.requests++;
        this.usage.input += j.usage?.prompt_tokens ?? 0;
        this.usage.output += j.usage?.completion_tokens ?? 0;
        return j.choices[0]!.message;
      }
      const body = (await res.text()).slice(0, 300);
      const wait = Number(res.headers.get("retry-after")) || 5 * attempt;
      if ((res.status !== 429 && res.status < 500) || attempt >= 4 || wait > 65) {
        const message = `${this.model.label}: HTTP ${res.status} ${body}`;
        throw [401, 402, 403, 429].includes(res.status) || res.status >= 500 ? new QuotaError(message) : new Error(message);
      }
      await sleep(wait * 1000);
    }
  }
}
