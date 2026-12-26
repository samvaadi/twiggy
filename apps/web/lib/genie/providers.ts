/** The LLMs Genie can use, tried in order. All of them offer an OpenAI-compatible chat API. */
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { wrapLanguageModel } from "ai";

export type Model = Extract<Parameters<typeof wrapLanguageModel>[0]["model"], { specificationVersion: "v4" }>;
type Env = Record<string, string | undefined>;

export const DEFAULT_CHAIN = "azure:gpt-4.1-mini,gemini:gemini-flash-lite-latest,groq:openai/gpt-oss-120b";

/** How long one provider may take to produce its first output before the next one is tried. */
const START_TIMEOUT_MS = 10_000;
/** A provider that just failed is tried last for this long, so users do not wait for it on every step. */
const COOLDOWN_MS = 60_000;

const KEYS: Record<string, string> = { azure: "AZURE_OPENAI_API_KEY", gemini: "GEMINI_API_KEY", groq: "GROQ_API_KEY" };

function create(provider: string, id: string, env: Env): Model | null {
  const key = env[KEYS[provider] ?? ""]?.trim();
  if (!key) return null;
  const settings = { name: provider, includeUsage: true };
  if (provider === "azure") {
    const endpoint = env.AZURE_OPENAI_ENDPOINT?.trim() ?? "";
    // Azure shows several longer addresses for the same resource; only the host matters.
    if (!URL.canParse(endpoint)) return null;
    return createOpenAICompatible({ ...settings, baseURL: `${new URL(endpoint).origin}/openai/v1`, headers: { "api-key": key } })(id);
  }
  const baseURL = provider === "gemini" ? "https://generativelanguage.googleapis.com/v1beta/openai" : "https://api.groq.com/openai/v1";
  return createOpenAICompatible({ ...settings, baseURL, apiKey: key })(id);
}

type Params = Parameters<Model["doStream"]>[0];

/**
 * A chat may contain steps made by another provider, and each one refuses something the others write:
 * Groq rejects reasoning text, and Gemini rejects tool calls without its own signature
 * (this placeholder is the one Google documents for calls made elsewhere).
 */
function adapt(params: Params, provider: string): Params {
  const gemini = provider.startsWith("gemini");
  return {
    ...params,
    prompt: params.prompt.map((m) => (m.role !== "assistant" ? m : {
      ...m,
      content: m.content.filter((p) => p.type !== "reasoning").map((p) => (
        gemini && p.type === "tool-call" && !p.providerOptions?.gemini?.thoughtSignature
          ? { ...p, providerOptions: { ...p.providerOptions, gemini: { thoughtSignature: "skip_thought_signature_validator" } } }
          : p)),
    })),
  };
}

type StreamResult = Awaited<ReturnType<Model["doStream"]>>;

/** Waits for the first real output, so a provider that connects and then stalls or fails can still be replaced. */
async function started(result: StreamResult, signal: AbortSignal): Promise<StreamResult> {
  const reader = result.stream.getReader();
  const waiting: Array<StreamResult["stream"] extends ReadableStream<infer P> ? P : never> = [];
  const aborted = new Promise<never>((_, reject) => { signal.addEventListener("abort", () => reject(signal.reason), { once: true }); });
  try {
    for (;;) {
      const { done, value } = await Promise.race([reader.read(), aborted]);
      if (done) break;
      if (value.type === "error") throw value.error;
      waiting.push(value);
      if (value.type !== "stream-start" && value.type !== "response-metadata") break;
    }
  } catch (e) {
    reader.cancel().catch(() => {});
    throw e;
  }
  return {
    ...result,
    stream: new ReadableStream({
      async pull(controller) {
        const next = waiting.shift();
        if (next) return controller.enqueue(next);
        const { done, value } = await reader.read();
        if (done) controller.close(); else controller.enqueue(value);
      },
      cancel: (reason) => reader.cancel(reason),
    }),
  };
}

/** One model that switches to the next when a call does not start: quota used up, key refused, provider down or stalled. */
export function withFallback(models: Model[]): Model {
  const [first] = models;
  if (!first) throw new Error("No LLM is configured. Set the key of at least one provider in LLM_CHAIN.");
  const failedAt = new Map<Model, number>();

  async function attempt<T>(signal: AbortSignal | undefined, call: (m: Model, signal: AbortSignal) => PromiseLike<T>): Promise<T> {
    const cooling = (m: Model) => Number(Date.now() - (failedAt.get(m) ?? 0) < COOLDOWN_MS);
    const order = [...models].sort((a, b) => cooling(a) - cooling(b));
    let last: unknown;
    for (const m of order) {
      const start = new AbortController();
      const timer = setTimeout(() => start.abort(new Error("The provider took too long to answer.")), START_TIMEOUT_MS);
      try {
        const result = await call(m, signal ? AbortSignal.any([signal, start.signal]) : start.signal);
        failedAt.delete(m);
        return result;
      } catch (e) {
        if (signal?.aborted) throw e; // the user pressed stop
        console.warn(`LLM ${m.provider}/${m.modelId} failed: ${(e as Error).message?.slice(0, 200)}`);
        failedAt.set(m, Date.now());
        last = e;
      } finally {
        clearTimeout(timer);
      }
    }
    throw last;
  }

  return wrapLanguageModel({
    model: first,
    middleware: {
      specificationVersion: "v4",
      wrapStream: ({ params }) => attempt(params.abortSignal, async (m, abortSignal) => started(await m.doStream({ ...adapt(params, m.provider), abortSignal }), abortSignal)),
      wrapGenerate: ({ params }) => attempt(params.abortSignal, (m, abortSignal) => m.doGenerate({ ...adapt(params, m.provider), abortSignal })),
    },
  });
}

/**
 * Answers a forced tool call without asking the LLM. When code has already decided the tool and its arguments, the LLM's
 * answer could only cost time and tokens. Anything not in `calls` goes to the model as usual.
 */
export function withoutForcedCalls(model: Model, calls: Record<string, unknown>): Model {
  return wrapLanguageModel({
    model,
    middleware: {
      specificationVersion: "v4",
      wrapStream: async ({ doStream, params }) => {
        const name = params.toolChoice?.type === "tool" ? params.toolChoice.toolName : undefined;
        if (!name || !Object.hasOwn(calls, name)) return doStream();
        return {
          stream: new ReadableStream({
            start(c) {
              c.enqueue({ type: "stream-start", warnings: [] });
              c.enqueue({ type: "tool-call", toolCallId: `call_${crypto.randomUUID().replaceAll("-", "")}`, toolName: name, input: JSON.stringify(calls[name]) });
              c.enqueue({ type: "finish", finishReason: { unified: "tool-calls", raw: undefined }, usage: NO_USAGE });
              c.close();
            },
          }),
        };
      },
    },
  });
}
const NO_USAGE = { inputTokens: { total: 0, noCache: 0, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 0, text: 0, reasoning: 0 } };

/** Builds the model from "provider:model,provider:model". Providers without a key are skipped. */
export function modelFromEnv(env: Env): Model {
  const models = (env.LLM_CHAIN?.trim() || DEFAULT_CHAIN).split(",").map((spec) => {
    const [provider = "", ...rest] = spec.trim().split(":");
    if (!KEYS[provider] || !rest.length) throw new Error(`LLM_CHAIN: "${spec}" is not provider:model. Providers: ${Object.keys(KEYS).join(", ")}.`);
    return create(provider, rest.join(":"), env);
  });
  return withFallback(models.filter((m) => m !== null));
}
