import { Router } from "express";
import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { requireAuth } from "../auth/middleware";
import { issueToken, revokeToken } from "../auth/tokens";
import type { DB } from "../db/client";
import { apiTokens } from "../db/schema";
import { AppError, notFound } from "../lib/errors";
import { isUuid, parseBody } from "../lib/validate";
import { loadCities, profileInputSchema } from "../services/profile";
import { getProfile, publicProfile, updateProfile } from "../services/users";

export function meRouter(db: DB) {
  const r = Router();
  r.use(requireAuth(db));

  r.get("/", async (req, res) => {
    const u = req.user!;
    res.json({ user: { id: u.id, email: u.email, name: u.name, isEval: u.isEval }, profile: publicProfile(await getProfile(db, u.id)) });
  });

  r.put("/profile", async (req, res) => {
    const body = parseBody(profileInputSchema(await loadCities(db)), req.body);
    res.json({ profile: publicProfile(await updateProfile(db, req.user!.id, body)) });
  });

  /** Personal MCP tokens: what a user pastes into Claude Desktop / Cursor. */
  r.get("/tokens", async (req, res) => {
    const rows = await db
      .select({ id: apiTokens.id, label: apiTokens.label, kind: apiTokens.kind, createdAt: apiTokens.createdAt, lastUsedAt: apiTokens.lastUsedAt })
      .from(apiTokens)
      .where(and(eq(apiTokens.userId, req.user!.id), eq(apiTokens.kind, "mcp"), isNull(apiTokens.revokedAt)))
      .orderBy(desc(apiTokens.createdAt));
    res.json({ tokens: rows });
  });

  r.post("/tokens", async (req, res) => {
    if (req.user!.tokenKind !== "session") throw new AppError("FORBIDDEN", "Create MCP tokens from a signed-in web session.", 403);
    const { label } = parseBody(z.object({ label: z.string().trim().max(60).optional() }), req.body);
    const t = await issueToken(db, req.user!.id, "mcp", label || "MCP client");
    res.status(201).json({ id: t.id, token: t.token, note: "Shown once. Use as: Authorization: Bearer <token>" });
  });

  r.delete("/tokens/:id", async (req, res) => {
    const ok = isUuid(req.params.id!) && await revokeToken(db, req.user!.id, req.params.id!);
    if (!ok) throw notFound("Token");
    res.status(204).end();
  });

  return r;
}
