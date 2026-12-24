"use client";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { type FormEvent, type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { call } from "@/lib/client";
import { toolRuns } from "@/lib/genie/results";
import type { Cart, GenieMessage, Me } from "@/lib/types";
import { CartPanel } from "./CartPanel";
import { Message } from "./Message";

const STARTERS = ["Something spicy under ₹300 in 30 minutes", "A light lunch", "Kuch teekha, do logon ke liye", "A dessert under ₹150"];
const CART_TOOLS = new Set(["add_to_cart", "update_cart_item", "remove_from_cart", "clear_cart", "place_order"]);

/** The route sends its errors as JSON. */
function errorText(e: Error): string {
  try {
    return (JSON.parse(e.message) as { error: { message: string } }).error.message;
  } catch {
    return e.message === "Failed to fetch" ? "No connection. Check your internet and try again." : e.message;
  }
}

export function Chat({ me, initial, onSettled }: { me: Me; initial: GenieMessage[]; onSettled: (m: GenieMessage[]) => void }) {
  const [input, setInput] = useState("");
  const [cart, setCart] = useState<Cart | null>(null);
  const [cartError, setCartError] = useState("");
  const transport = useMemo(() => new DefaultChatTransport<GenieMessage>({ api: "/api/chat" }), []);
  const { messages, sendMessage, status, stop, error, regenerate } = useChat<GenieMessage>({
    messages: initial, transport, throttle: 40,
    onError: (e) => { if (e.message.includes('"UNAUTHORIZED"')) window.location.assign("/login"); },
  });
  const busy = status === "submitted" || status === "streaming";

  const changeCart = useCallback(async (method = "GET", body?: unknown) => {
    try {
      setCart(await call<Cart>("/api/twiggy/cart", method, body));
      setCartError("");
    } catch (e) {
      setCartError((e as Error).message);
    }
  }, []);

  // The panel reloads as soon as a tool changes the cart, while Genie is still typing, and again when the reply ends.
  const cartChanges = messages.flatMap(toolRuns).filter((r) => CART_TOOLS.has(r.name) && r.state === "ok").length;
  useEffect(() => { void changeCart(); }, [cartChanges, busy, changeCart]);

  const settled = useRef(onSettled);
  settled.current = onSettled;
  useEffect(() => { if (!busy) settled.current(messages); }, [busy, messages]);

  // Follow the conversation, unless the user has scrolled up to read.
  const log = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  useEffect(() => { if (following.current) log.current?.scrollTo({ top: log.current.scrollHeight }); }, [messages, status]);

  const send = (text: string) => {
    if (busy || !text.trim()) return;
    following.current = true;
    void sendMessage({ text: text.trim() });
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    send(input);
    setInput("");
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) submit(e);
  };

  return (
    <main className="workspace">
      <section className="conversation" aria-label="Chat with Genie">
        <div className="log" ref={log} onScroll={(e) => { const el = e.currentTarget; following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }}>
          {!messages.length && (
            <div className="empty">
              <h1>Hungry, {me.user.isEval ? "friend" : me.user.name.split(" ")[0]}?</h1>
              <p>Tell Genie a dish, a mood or a budget. Your diet and allergies are always applied.</p>
              <div className="chips">{STARTERS.map((s) => <button key={s} type="button" className="chip" onClick={() => send(s)}>{s}</button>)}</div>
            </div>
          )}
          {messages.map((m, i) => (
            <Message key={m.id} message={m} earlier={messages.slice(0, i)} latest={i === messages.length - 1} busy={busy} cart={cart} send={send} />
          ))}
          {status === "submitted" && <p className="thinking" role="status">Genie is thinking…</p>}
          {error && (
            <div className="error" role="alert"><p>{errorText(error)}</p><button type="button" className="link" onClick={() => void regenerate()}>Try again</button></div>
          )}
        </div>
        <form className="composer" onSubmit={submit}>
          <textarea aria-label="Message Genie" rows={1} maxLength={2000} value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={onKey} placeholder="What do you feel like eating?" autoFocus />
          {busy ? <button type="button" onClick={() => void stop()}>Stop</button> : <button className="primary" disabled={!input.trim()}>Send</button>}
        </form>
      </section>
      <CartPanel cart={cart} error={cartError} busy={busy} change={changeCart} send={send} />
    </main>
  );
}
