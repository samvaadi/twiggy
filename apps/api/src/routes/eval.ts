import { Router } from "express";
import { issueToken } from "../auth/tokens";
import type { DB } from "../db/client";
import { AppError } from "../lib/errors";
import { rateLimit } from "../lib/rateLimit";
import { parseBody } from "../lib/validate";
import { loadCities, profileInputSchema } from "../services/profile";
import { createUser } from "../services/users";

/**
 * POST /api/eval/token — required by the automated tests.
 * Body: {"diet": "veg"|"jain"|"eggetarian"|"nonveg", "allergens": [...], "city": "...", "budget": 500}
 * Creates a fresh, isolated user with that profile and returns {"token": "..."} usable as the MCP bearer token.
 */
export function evalRouter(db: DB, enabled: boolean) {
  const r = Router();
  r.post("/token", rateLimit({ name: "eval", windowMs: 60_000, max: 120 }), async (req, res) => {
    if (!enabled) throw new AppError("DISABLED", "Eval tokens are disabled on this deployment.", 403);
    const profile = parseBody(profileInputSchema(await loadCities(db)), req.body);
    const user = await createUser(db, { isEval: true, profile });
    const { token } = await issueToken(db, user.id, "eval", "eval");
    res.status(201).json({ token });
  });
  return r;
}
