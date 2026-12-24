/** Calls from the browser to this app's own routes. */
export class RequestError extends Error {
  constructor(message: string, readonly code: string, readonly status: number) { super(message); }
}

export async function call<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  let r: Response;
  try {
    r = await fetch(path, { method, headers: body === undefined ? undefined : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new RequestError("No connection. Check your internet and try again.", "OFFLINE", 0);
  }
  if (r.status === 204) return undefined as T;
  const data = await r.json().catch(() => null) as { error?: { code: string; message: string } } | null;
  if (r.ok && data) return data as T;
  if (r.status === 401 && data?.error?.code === "UNAUTHORIZED") window.location.assign("/login");
  throw new RequestError(data?.error?.message ?? "Something went wrong. Please try again.", data?.error?.code ?? "ERROR", r.status);
}

export const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;
