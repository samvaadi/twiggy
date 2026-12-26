"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { call } from "@/lib/client";
import { type GenieMessage, labelOf, type Me } from "@/lib/types";
import { Brand } from "./Brand";
import { Chat, type View } from "./Chat";

const historyKey = (userId: string) => `genie-chat:${userId}`;

function loadHistory(userId: string): GenieMessage[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(historyKey(userId)) ?? "[]");
    return Array.isArray(saved) ? saved as GenieMessage[] : [];
  } catch {
    return [];
  }
}

function saveHistory(userId: string, messages: GenieMessage[]) {
  try {
    if (messages.length) localStorage.setItem(historyKey(userId), JSON.stringify(messages));
    else localStorage.removeItem(historyKey(userId));
  } catch { /* storage is full or blocked: the chat still works, it just will not survive a reload */ }
}

export function Home() {
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState("");
  const [slow, setSlow] = useState(false);
  const [chatNo, setChatNo] = useState(0);
  const [view, setView] = useState<View>("chat");

  const load = () => { setError(""); call<Me>("/api/twiggy/me").then(setMe, (e: Error) => setError(e.message)); };
  useEffect(() => {
    load();
    const t = setTimeout(() => setSlow(true), 4000);
    return () => clearTimeout(t);
  }, []);

  async function logout() {
    if (me) saveHistory(me.user.id, []);
    await call("/api/auth/logout", "POST").catch(() => {});
    window.location.assign("/login");
  }

  const p = me?.profile;
  return (
    <div className="page app">
      <header className="top">
        <Brand />
        {me && (
          <div className="views" role="group" aria-label="View">
            <button type="button" aria-pressed={view === "chat"} onClick={() => setView("chat")}>Chat</button>
            <button type="button" aria-pressed={view === "menu"} onClick={() => setView("menu")}>Menu</button>
            <button type="button" aria-pressed={view === "orders"} onClick={() => setView("orders")}>Orders</button>
          </div>
        )}
        {p && (
          <Link href="/profile" className="rules" title="Change your profile">
            <span>{labelOf(p.diet)}</span>
            {p.allergens.map((a) => <span key={a} className="no">No {labelOf(a).toLowerCase()}</span>)}
            <span>{p.city}</span>
          </Link>
        )}
        <nav>
          {me && <button type="button" className="link" onClick={() => { saveHistory(me.user.id, []); setChatNo((n) => n + 1); setView("chat"); }}>New chat</button>}
          <Link href="/profile">Profile</Link>
          <button type="button" className="link" onClick={logout}>Log out</button>
        </nav>
      </header>
      {me
        ? <Chat key={chatNo} me={me} view={view} setView={setView} initial={loadHistory(me.user.id)} onSettled={(m) => saveHistory(me.user.id, m)} />
        : (
          <main className="waiting" role="status">
            {error ? <><p>{error}</p><button type="button" className="primary" onClick={load}>Try again</button></>
              : <p>{slow ? "Waking up the kitchen. This can take up to a minute after a quiet spell." : "Loading…"}</p>}
          </main>
        )}
    </div>
  );
}
