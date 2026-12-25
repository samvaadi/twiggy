import type { NextFunction, Request, Response } from "express";
import { AppError } from "./errors";

/** Small fixed-window, in-memory limiter keyed by IP (or by `key`). Enough for one instance; swap for Redis if scaled out. */
export function rateLimit(opts: { windowMs: number; max: number; name: string; key?: (req: Request) => string | undefined; message?: string }) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return (req: Request, _res: Response, next: NextFunction) => {
    const key = `${opts.name}:${opts.key?.(req) ?? req.ip}`;
    const now = Date.now();
    const cur = hits.get(key);
    if (!cur || cur.resetAt <= now) {
      hits.set(key, { count: 1, resetAt: now + opts.windowMs });
      if (hits.size > 10_000) for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
      return next();
    }
    if (++cur.count > opts.max) return next(new AppError("RATE_LIMITED", opts.message ?? "Too many requests, slow down.", 429));
    next();
  };
}
