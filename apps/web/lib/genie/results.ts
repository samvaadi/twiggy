/** Reading tool results out of chat messages. Shared by the agent and the browser, so it imports only types. */
import type { UIMessage } from "ai";

/** What a tool call returns to the chat: the MCP text content, plus how long the call took. */
export interface ToolOutput { content: Array<{ type: string; text?: string }>; isError?: boolean; ms?: number }

export interface ToolRun {
  id: string; name: string; input: Record<string, unknown>;
  state: "running" | "ok" | "error" | "stopped";
  data?: Record<string, unknown>;
  error?: { code: string; message: string; [k: string]: unknown };
  ms?: number;
}

/** Error code of a call that failed on our side, so the server never decided anything about it. */
export const NOT_SENT = "ERROR";

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function parse(text: string | undefined): Record<string, unknown> | undefined {
  try {
    const v: unknown = JSON.parse(text ?? "");
    return isObject(v) ? v : undefined;
  } catch {
    return undefined;
  }
}

/** Reads what a tool returned: its data, or the error the server gave. */
export function readOutput(output: unknown): Pick<ToolRun, "state" | "data" | "error" | "ms"> {
  const out = output as ToolOutput | undefined;
  const text = Array.isArray(out?.content) ? out.content[0]?.text : undefined;
  const data = parse(text);
  if (!out?.isError && data) return { state: "ok", data, ms: out?.ms };
  const e = isObject(data?.error) ? data.error : {};
  return { state: "error", ms: out?.ms, error: { ...e, code: String(e.code ?? NOT_SENT), message: String(e.message ?? text ?? "The tool returned no result.") } };
}

/** Reads one message part as a tool call, or returns null when it is something else. */
export function toolRun(part: UIMessage["parts"][number]): ToolRun | null {
  if (part.type !== "dynamic-tool") return null;
  const base = { id: part.toolCallId, name: part.toolName, input: isObject(part.input) ? part.input : {} };
  if (part.state === "output-error") return { ...base, state: "error", error: { code: NOT_SENT, message: part.errorText } };
  if (part.state !== "output-available") return { ...base, state: "running" };
  return { ...base, ...readOutput(part.output) };
}

export const toolRuns = (m: UIMessage | undefined): ToolRun[] => m?.parts.map(toolRun).filter((r) => r !== null) ?? [];

export const messageText = (m: UIMessage | undefined): string =>
  m?.parts.map((p) => (p.type === "text" ? p.text : "")).filter(Boolean).join("\n") ?? "";
