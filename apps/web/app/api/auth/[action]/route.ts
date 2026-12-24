/** Sign-up, login, guest and logout. The API returns a token; the browser only gets the cookie. */
import { apiUrl, clearToken, errorJson, getToken, setToken, unreachable } from "@/lib/session";

export const maxDuration = 120; // the API's free host can take a minute to wake up

const ROUTES: Record<string, string> = { login: "/api/auth/login", signup: "/api/auth/signup", guest: "/api/eval/token" };

export async function POST(req: Request, { params }: { params: Promise<{ action: string }> }) {
  const { action } = await params;
  if (action === "logout") {
    const token = await getToken();
    await clearToken();
    if (token) await fetch(new URL("/api/auth/logout", apiUrl()), { method: "POST", headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
    return new Response(null, { status: 204 });
  }
  const route = Object.hasOwn(ROUTES, action) ? ROUTES[action] : undefined;
  if (!route) return errorJson("NOT_FOUND", "Route not found.", 404);
  let r: Response;
  let body: { token?: string; expiresAt?: string };
  try {
    r = await fetch(new URL(route, apiUrl()), { method: "POST", headers: { "Content-Type": "application/json" }, body: await req.text(), cache: "no-store" });
    body = await r.json() as typeof body;
  } catch {
    return unreachable();
  }
  if (!r.ok || !body.token) return Response.json(body, { status: r.ok ? 502 : r.status });
  await setToken(body.token, body.expiresAt);
  return Response.json({ ok: true });
}
