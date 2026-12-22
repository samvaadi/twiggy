import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull, or } from "drizzle-orm";
import type { DB } from "../db/client";
import { apiTokens, users } from "../db/schema";

export type TokenKind = "session" | "mcp" | "eval";

const PREFIX: Record<TokenKind, string> = { session: "tws_", mcp: "twm_", eval: "twe_" };
const TTL_MS: Record<TokenKind, number | null> = {
  session: 7 * 24 * 3600_000,
  eval: 7 * 24 * 3600_000,
  mcp: null, // personal access tokens live until revoked
};

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Creates an opaque bearer token. Only its hash is stored; the plaintext is returned once. */
export async function issueToken(db: DB, userId: string, kind: TokenKind, label?: string): Promise<{ token: string; id: string; expiresAt: Date | null }> {
  const token = PREFIX[kind] + randomBytes(32).toString("base64url");
  const ttl = TTL_MS[kind];
  const expiresAt = ttl ? new Date(Date.now() + ttl) : null;
  const [row] = await db
    .insert(apiTokens)
    .values({ userId, tokenHash: hashToken(token), kind, label: label ?? null, expiresAt })
    .returning({ id: apiTokens.id });
  return { token, id: row!.id, expiresAt };
}

export interface AuthedUser {
  id: string;
  email: string;
  name: string;
  isEval: boolean;
  tokenId: string;
  tokenKind: TokenKind;
}

/** Resolves a bearer token to its user, or null if unknown, revoked or expired. */
export async function resolveToken(db: DB, token: string): Promise<AuthedUser | null> {
  if (!token || token.length > 200) return null;
  const now = new Date();
  const [row] = await db
    .select({
      id: users.id, email: users.email, name: users.name, isEval: users.isEval,
      tokenId: apiTokens.id, tokenKind: apiTokens.kind,
    })
    .from(apiTokens)
    .innerJoin(users, eq(users.id, apiTokens.userId))
    .where(and(
      eq(apiTokens.tokenHash, hashToken(token)),
      isNull(apiTokens.revokedAt),
      or(isNull(apiTokens.expiresAt), gt(apiTokens.expiresAt, now)),
    ))
    .limit(1);
  if (!row) return null;
  // Best-effort usage stamp; never blocks auth.
  db.update(apiTokens).set({ lastUsedAt: now }).where(eq(apiTokens.id, row.tokenId)).catch(() => {});
  return row;
}

export async function revokeToken(db: DB, userId: string, tokenId: string): Promise<boolean> {
  const res = await db
    .update(apiTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(apiTokens.id, tokenId), eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)))
    .returning({ id: apiTokens.id });
  return res.length > 0;
}

