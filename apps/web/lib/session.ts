/** The user's API token lives in an httpOnly cookie, so page scripts can never read it. */
import { cookies } from "next/headers";

const COOKIE = "twiggy_session";

export const apiUrl = () => process.env.API_URL?.trim() || "http://localhost:8080";

export const getToken = async (): Promise<string | undefined> => (await cookies()).get(COOKIE)?.value;

export async function setToken(token: string, expiresAt?: string) {
  (await cookies()).set(COOKIE, token, {
    // SameSite=Lax stops other sites from sending requests as this user.
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/",
    expires: expiresAt ? new Date(expiresAt) : new Date(Date.now() + 7 * 24 * 60 * 60_000),
  });
}

export const clearToken = async () => { (await cookies()).delete(COOKIE); };

export const errorJson = (code: string, message: string, status: number) => Response.json({ error: { code, message } }, { status });

export const unreachable = () => errorJson("API_UNREACHABLE", "Twiggy's server is not answering. It may be waking up, so try again in a minute.", 502);
