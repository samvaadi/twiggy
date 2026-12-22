import type { NextFunction, Request, Response } from "express";
import type { DB } from "../db/client";
import { unauthorized } from "../lib/errors";
import { type AuthedUser, resolveToken } from "./tokens";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthedUser;
    }
  }
}

export function bearerFrom(req: Request): string | null {
  const h = req.headers.authorization;
  if (!h) return null;
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  return m ? m[1]!.trim() : null;
}

/** Requires a valid bearer token; the user id always comes from the token, never from the request body. */
export function requireAuth(db: DB) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const token = bearerFrom(req);
      const user = token ? await resolveToken(db, token) : null;
      if (!user) throw unauthorized();
      req.user = user;
      next();
    } catch (e) {
      next(e);
    }
  };
}
