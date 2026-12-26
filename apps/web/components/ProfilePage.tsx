"use client";
import Link from "next/link";
import { type FormEvent, useEffect, useState } from "react";
import { call } from "@/lib/client";
import type { Me } from "@/lib/types";
import { Brand } from "./Brand";
import { ProfileFields, readProfile } from "./ProfileFields";

export function ProfilePage({ mcpUrl }: { mcpUrl: string }) {
  const [me, setMe] = useState<Me | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { call<Me>("/api/twiggy/me").then(setMe, (e: Error) => setStatus({ ok: false, text: e.message })); }, []);

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    try {
      const { profile } = await call<Pick<Me, "profile">>("/api/twiggy/me/profile", "PUT", readProfile(new FormData(e.currentTarget)));
      setMe((m) => m && { ...m, profile });
      setStatus({ ok: true, text: "Saved. Genie uses this from your next message." });
    } catch (err) {
      setStatus({ ok: false, text: (err as Error).message });
    }
  }

  return (
    <div className="page">
      <header className="top"><Brand /><nav><Link href="/">Back to chat</Link></nav></header>
      <main className="settings">
        <section className="card">
          <h1>Your profile</h1>
          <p className="muted">Every search, cart and order is checked against this, in the chat and in connected apps.</p>
          {/* The key redraws the fields with the server's version, e.g. "peanuts" saved as Peanut. */}
          {me && <form onSubmit={save} key={JSON.stringify(me.profile)}><ProfileFields initial={me.profile} /><button className="primary">Save profile</button></form>}
          {!me && !status && <p className="muted">Loading…</p>}
          {status && <p className={status.ok ? "good" : "error"} role="status">{status.text}</p>}
        </section>
        {me && (me.user.isEval
          ? <section className="card"><h2>Connect another assistant</h2><p className="muted">Create an account to get a personal token for Claude Desktop, Cursor or any other MCP client.</p></section>
          : <Tokens mcpUrl={mcpUrl} />)}
      </main>
    </div>
  );
}

interface Token { id: string; label: string | null; createdAt: string; lastUsedAt: string | null }

function Tokens({ mcpUrl }: { mcpUrl: string }) {
  const [tokens, setTokens] = useState<Token[]>([]);
  const [created, setCreated] = useState<{ name: string; token: string } | null>(null);
  const [error, setError] = useState("");
  const load = () => call<{ tokens: Token[] }>("/api/twiggy/me/tokens").then((r) => setTokens(r.tokens), (e: Error) => setError(e.message));
  useEffect(() => { void load(); }, []);

  const act = (work: Promise<unknown>) => { setError(""); work.then(load, (e: Error) => setError(e.message)); };
  const create = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const label = String(new FormData(e.currentTarget).get("label") ?? "").trim();
    const form = e.currentTarget;
    act(call<{ token: string }>("/api/twiggy/me/tokens", "POST", { label }).then((r) => { setCreated({ name: label, token: r.token }); form.reset(); }));
  };
  const date = (s: string) => new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

  return (
    <section className="card">
      <h2>Connect another assistant</h2>
      <p className="muted">Order from Claude Desktop, Cursor or any MCP client. A token acts as you, so keep it private.</p>
      <form onSubmit={create} className="row end">
        <label className="field">Name for this token<input name="label" required maxLength={60} placeholder="My laptop" /></label>
        <button className="primary">Create token</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {created && (
        <div className="new-token">
          <p><strong>{created.name}</strong> is ready. Copy what your app needs now: it cannot be copied again after you press Done.</p>
          <div className="actions">
            <CopyButton label="Copy token" text={created.token} />
            <CopyButton label="Copy for Cursor" text={JSON.stringify({ mcpServers: { twiggy: { url: mcpUrl, headers: { Authorization: `Bearer ${created.token}` } } } }, null, 2)} />
            <CopyButton label="Copy for Claude Desktop" text={JSON.stringify({ mcpServers: { twiggy: { command: "npx", args: ["-y", "mcp-remote", mcpUrl, "--header", "Authorization:${AUTH}"], env: { AUTH: `Bearer ${created.token}` } } } }, null, 2)} />
            <button type="button" className="link" onClick={() => setCreated(null)}>Done</button>
          </div>
          <p className="muted">Paste into mcp.json for Cursor, or claude_desktop_config.json for Claude Desktop.</p>
        </div>
      )}
      <ul className="tokens">
        {tokens.map((t) => (
          <li key={t.id}>
            <span>{t.label || "MCP client"}<small>Created {date(t.createdAt)} · {t.lastUsedAt ? `last used ${date(t.lastUsedAt)}` : "never used"}</small></span>
            <button type="button" className="link" onClick={() => { setCreated(null); act(call(`/api/twiggy/me/tokens/${t.id}`, "DELETE")); }}>Revoke</button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Copies without ever showing the text, because it contains the token. */
function CopyButton({ label, text }: { label: string; text: string }) {
  const [state, setState] = useState<"" | "Copied" | "Copying was blocked by the browser">("");
  const copy = () => navigator.clipboard.writeText(text).then(() => setState("Copied"), () => setState("Copying was blocked by the browser")).finally(() => setTimeout(() => setState(""), 2500));
  return <button type="button" onClick={copy}><span aria-live="polite">{state || label}</span></button>;
}
