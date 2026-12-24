/** Passes the browser's calls to the Twiggy API and adds the token from the cookie. Streams pass through unchanged. */
import { apiUrl, clearToken, errorJson, getToken, unreachable } from "@/lib/session";

export const maxDuration = 300; // order tracking streams; the browser reconnects when one ends

const ALLOWED = new Set(["me", "cart", "orders", "restaurants", "cities"]);

async function forward(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  if (!ALLOWED.has(path[0] ?? "") || path.some((p) => p === "." || p === "..")) return errorJson("NOT_FOUND", "Route not found.", 404);
  const token = await getToken();
  if (!token && path[0] !== "cities") return errorJson("UNAUTHORIZED", "Please log in again.", 401);

  const url = new URL(`/api/${path.map(encodeURIComponent).join("/")}${new URL(req.url).search}`, apiUrl());
  const body = req.method === "GET" ? undefined : await req.text();
  let r: Response;
  try {
    r = await fetch(url, {
      method: req.method, body: body || undefined, signal: req.signal, cache: "no-store",
      headers: { ...(token && { Authorization: `Bearer ${token}` }), ...(body && { "Content-Type": "application/json" }) },
    });
  } catch {
    return unreachable();
  }
  if (r.status === 401) await clearToken();
  return new Response(r.body, {
    status: r.status,
    headers: { "Content-Type": r.headers.get("content-type") ?? "application/json", "Cache-Control": "no-store, no-transform" },
  });
}

export { forward as DELETE, forward as GET, forward as PATCH, forward as POST, forward as PUT };
