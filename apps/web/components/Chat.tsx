"use client";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { type FormEvent, type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { call } from "@/lib/client";
import { mealAt, MEALS } from "@/lib/genie/daytime";
import { usualOrder } from "@/lib/genie/favourites";
import { messageText, toolRuns } from "@/lib/genie/results";
import type { Cart, GenieMessage, Me, Orders as OrderList } from "@/lib/types";
import { useVoice } from "@/lib/useVoice";
import { Browse } from "./Browse";
import { CartPanel } from "./CartPanel";
import { Message } from "./Message";
import { Orders } from "./Orders";
import { Listening, MicButton, VoiceBar } from "./VoiceControls";

const CART_TOOLS = new Set(["add_to_cart", "update_cart_item", "remove_from_cart", "clear_cart", "place_order"]);

/** The route sends its errors as JSON. */
function errorText(e: Error): string {
  try {
    return (JSON.parse(e.message) as { error: { message: string } }).error.message;
  } catch {
    return e.message === "Failed to fetch" ? "No connection. Check your internet and try again." : e.message;
  }
}

export type View = "chat" | "menu" | "orders";
interface Props { me: Me; view: View; setView: (v: View) => void; initial: GenieMessage[]; onSettled: (m: GenieMessage[]) => void }

export function Chat({ me, view, setView, initial, onSettled }: Props) {
  const [input, setInput] = useState("");
  const [meal] = useState(() => MEALS[mealAt(new Date())]);
  const [usual, setUsual] = useState("");
  const [cart, setCart] = useState<Cart | null>(null);
  const [cartError, setCartError] = useState("");
  const transport = useMemo(() => new DefaultChatTransport<GenieMessage>({ api: "/api/chat" }), []);
  const speak = useRef((_: string) => {});
  const { messages, sendMessage, status, stop, error, regenerate } = useChat<GenieMessage>({
    messages: initial, transport, throttle: 40,
    onFinish: ({ message, isAbort, isDisconnect, isError }) => { if (!isAbort && !isDisconnect && !isError) speak.current(messageText(message)); },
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

  // A shortcut only: without it the chat works the same, so an error is ignored.
  useEffect(() => {
    if (!messages.length) call<OrderList>("/api/twiggy/orders?limit=20").then((r) => setUsual(usualOrder(r.orders)?.restaurant.name ?? ""), () => {});
  }, []);

  const settled = useRef(onSettled);
  settled.current = onSettled;
  useEffect(() => { if (!busy) settled.current(messages); }, [busy, messages]);

  // Follow the conversation, unless the user has scrolled up to read.
  const log = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  useEffect(() => { if (following.current) log.current?.scrollTo({ top: log.current.scrollHeight }); }, [messages, status, view]);

  const send = (text: string) => {
    if (busy || !text.trim()) return;
    following.current = true;
    setView("chat");
    voice.hush();
    void sendMessage({ text: text.trim() });
  };
  // Spoken words are sent at once, unless they were cut off or belong to a message the user was already typing.
  const voice = useVoice((text, complete) => {
    if (complete && !busy && !input.trim()) send(text);
    else setInput((typed) => `${typed.trimEnd()} ${text}`.trim());
  });
  speak.current = voice.speak;
  const { hush } = voice;
  useEffect(() => { if (view !== "chat") hush(); }, [view, hush]);
  // Loaded when first opened, then kept, so the filters and the place on the page survive a look at the chat.
  const [menuOpened, setMenuOpened] = useState(false);
  useEffect(() => { if (view === "menu") setMenuOpened(true); }, [view]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy || voice.listening) return;
    send(input);
    setInput("");
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) submit(e);
  };

  return (
    <main className="workspace">
      {menuOpened && <div className="browse-scroll" hidden={view !== "menu"}><Browse me={me} cart={cart} busy={busy} onCart={setCart} /></div>}
      {view === "orders" && <div className="browse-scroll"><Orders cart={cart} busy={busy} onCart={setCart} send={send} /></div>}
      <section className="conversation" aria-label="Chat with Genie" hidden={view !== "chat"}>
        <div className="log" ref={log} onScroll={(e) => { const el = e.currentTarget; following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }}>
          {!messages.length && (
            <div className="empty">
              <h1>Hungry, {me.user.isEval ? "friend" : me.user.name.split(" ")[0]}?</h1>
              <p>{meal.greeting} Tell Genie a dish, a mood or a budget. Your diet and allergies are always applied.</p>
              <div className="chips">{usual && <button type="button" className="chip" onClick={() => send("Order my usual")}>My usual from {usual}</button>}{meal.starters.map((s) => <button key={s} type="button" className="chip" onClick={() => send(s)}>{s}</button>)}<button type="button" className="chip" onClick={() => setView("menu")}>See all food in {me.profile.city}</button></div>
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
        {voice.listening && <Listening voice={voice} />}
        <form className="composer" onSubmit={submit} hidden={voice.listening}>
          <textarea aria-label="Message Genie" rows={1} maxLength={2000} value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={onKey} placeholder="What do you feel like eating?" autoFocus />
          {busy ? <button type="button" onClick={() => void stop()}>Stop</button> : <><MicButton voice={voice} /><button className="primary" disabled={!input.trim()}>Send</button></>}
        </form>
        <VoiceBar voice={voice} />
      </section>
      <CartPanel cart={cart} error={cartError} busy={busy} change={changeCart} send={send} />
    </main>
  );
}
