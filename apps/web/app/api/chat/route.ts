import { createUIMessageStreamResponse, safeValidateUIMessages, toUIMessageStream, type UIMessage } from "ai";
import { ApiError, runGenie } from "@/lib/genie/agent";
import { type Model, modelFromEnv } from "@/lib/genie/providers";
import { messageText } from "@/lib/genie/results";
import { apiUrl, clearToken, errorJson, getToken } from "@/lib/session";
import type { ReplyInfo } from "@/lib/types";

export const maxDuration = 300;

const MAX_BODY = 2_000_000;
const MAX_TEXT = 2_000;

let model: Model | undefined; // kept between requests, so a provider that just failed is remembered

export async function POST(req: Request) {
  const token = await getToken();
  if (!token) return errorJson("UNAUTHORIZED", "Please log in again.", 401);

  const raw = await req.text();
  if (raw.length > MAX_BODY) return errorJson("TOO_LARGE", "This chat is too long. Start a new one.", 413);
  let body: { messages?: unknown };
  try {
    body = JSON.parse(raw) as typeof body;
  } catch {
    return errorJson("INVALID_JSON", "Request body is not valid JSON.", 400);
  }
  const checked = await safeValidateUIMessages({ messages: body?.messages });
  if (!checked.success) return errorJson("INVALID_MESSAGES", "The chat history could not be read. Start a new chat.", 400);
  const messages = (checked.data as UIMessage[]).filter((m) => m.role !== "system");
  const last = messages.at(-1);
  const text = messageText(last);
  if (last?.role !== "user" || !text.trim()) return errorJson("NO_MESSAGE", "Write a message first.", 400);
  if (text.length > MAX_TEXT) return errorJson("TOO_LARGE", `Keep a message under ${MAX_TEXT} characters.`, 413);

  // Only a clear refusal stops the chat. If the API is down, the agent reports that itself.
  const limit = await fetch(new URL("/api/me/chat-turn", apiUrl()), { method: "POST", headers: { Authorization: `Bearer ${token}` } }).catch(() => null);
  if (limit?.status === 429) {
    const refused = await limit.json().catch(() => null) as { error?: { message?: string } } | null;
    return errorJson("RATE_LIMITED", refused?.error?.message ?? "Too many messages. Wait a minute and try again.", 429);
  }

  try {
    const started = Date.now();
    const result = await runGenie({ messages, token, apiUrl: apiUrl(), model: model ??= modelFromEnv(process.env), abortSignal: req.signal });
    let answeredBy: string | undefined;
    return createUIMessageStreamResponse({
      stream: toUIMessageStream({
        stream: result.stream,
        sendReasoning: false,
        messageMetadata: ({ part }): ReplyInfo | undefined => {
          if (part.type === "finish-step") answeredBy = part.response.modelId;
          if (part.type === "finish") return { model: answeredBy, ms: Date.now() - started, tokens: part.totalUsage.totalTokens };
        },
        // Provider errors can contain account details; the full error is in the server log.
        onError: () => "Genie could not finish that reply. Your cart is unchanged by the error, and nothing is ordered without your yes. Please try again.",
      }),
    });
  } catch (e) {
    console.error("Chat failed:", e);
    if (e instanceof ApiError && e.status === 401) {
      await clearToken();
      return errorJson("UNAUTHORIZED", e.message, 401);
    }
    return errorJson("CHAT_FAILED", e instanceof ApiError ? e.message : "Genie is not available right now. Please try again.", 502);
  }
}
