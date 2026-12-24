import { Router } from "express";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { requireAuth } from "../auth/middleware";
import { hashPassword, verifyPassword } from "../auth/password";
import { issueToken, revokeToken } from "../auth/tokens";
import type { DB } from "../db/client";
import { users } from "../db/schema";
import { AppError } from "../lib/errors";
import { rateLimit } from "../lib/rateLimit";
import { parseBody } from "../lib/validate";
import { type Cities, loadCities, profileInputSchema } from "../services/profile";
import { createUser, getProfile, publicProfile } from "../services/users";

const signupSchema = (cities: Cities) => z.object({
  email: z.email().max(200),
  password: z.string().min(8, "Password must be at least 8 characters.").max(200),
  name: z.string().trim().min(1).max(100),
  profile: profileInputSchema(cities),
});

const loginSchema = z.object({ email: z.string().max(200), password: z.string().max(200) });

// Used to equalise timing when the email does not exist.
const DUMMY_HASH = hashPassword("dummy-password-for-timing");

export function authRouter(db: DB) {
  const r = Router();
  const limiter = rateLimit({ name: "auth", windowMs: 60_000, max: 20 });

  r.post("/signup", limiter, async (req, res) => {
    const body = parseBody(signupSchema(await loadCities(db)), req.body);
    const user = await createUser(db, { email: body.email, password: body.password, name: body.name, profile: body.profile });
    const { token, expiresAt } = await issueToken(db, user.id, "session", "web");
    res.status(201).json({ token, expiresAt, user: { id: user.id, email: user.email, name: user.name }, profile: publicProfile(await getProfile(db, user.id)) });
  });

  r.post("/login", limiter, async (req, res) => {
    const body = parseBody(loginSchema, req.body);
    const [user] = await db.select().from(users).where(eq(users.email, body.email.trim().toLowerCase())).limit(1);
    const ok = user?.passwordHash ? await verifyPassword(body.password, user.passwordHash) : (await verifyPassword(body.password, await DUMMY_HASH), false);
    if (!user || !ok) throw new AppError("INVALID_CREDENTIALS", "Email or password is incorrect.", 401);
    const { token, expiresAt } = await issueToken(db, user.id, "session", "web");
    res.json({ token, expiresAt, user: { id: user.id, email: user.email, name: user.name } });
  });

  r.post("/logout", requireAuth(db), async (req, res) => {
    await revokeToken(db, req.user!.id, req.user!.tokenId);
    res.status(204).end();
  });

  return r;
}
