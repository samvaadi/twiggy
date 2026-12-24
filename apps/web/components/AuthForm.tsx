"use client";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { call } from "@/lib/client";
import { ProfileFields, readProfile } from "./ProfileFields";

type Mode = "login" | "signup" | "guest";
const TABS: Array<{ id: Mode; label: string }> = [{ id: "login", label: "Log in" }, { id: "signup", label: "Sign up" }, { id: "guest", label: "Try as guest" }];
const SUBMIT: Record<Mode, string> = { login: "Log in", signup: "Create account", guest: "Start ordering" };

export function AuthForm() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("login");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const account = { email: String(form.get("email") ?? "").trim(), password: String(form.get("password") ?? "") };
    setBusy(true);
    setError("");
    try {
      await call(`/api/auth/${mode}`, "POST",
        mode === "login" ? account : mode === "guest" ? readProfile(form) : { ...account, name: String(form.get("name")), profile: readProfile(form) });
      router.replace("/");
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <section className="card auth-card">
      <div className="tabs" role="group" aria-label="How to continue">
        {TABS.map((t) => <button key={t.id} type="button" aria-pressed={mode === t.id} onClick={() => { setMode(t.id); setError(""); }}>{t.label}</button>)}
      </div>
      <form onSubmit={submit}>
        {mode === "guest" && <p className="muted">No account needed. Guest orders are simulated like any other and the session lasts 7 days.</p>}
        {mode === "signup" && <label className="field">Name<input name="name" required maxLength={100} autoComplete="name" /></label>}
        {mode !== "guest" && (
          <>
            <label className="field">Email<input name="email" type="email" required autoComplete="email" /></label>
            <label className="field">Password<input name="password" type="password" required minLength={mode === "signup" ? 8 : undefined} autoComplete={mode === "signup" ? "new-password" : "current-password"} /></label>
          </>
        )}
        {mode !== "login" && <ProfileFields />}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>{busy ? "One moment…" : SUBMIT[mode]}</button>
      </form>
    </section>
  );
}
