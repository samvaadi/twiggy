import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { hashPassword } from "../auth/password";
import type { DB } from "../db/client";
import { userProfiles, users } from "../db/schema";
import { AppError, notFound } from "../lib/errors";
import { type ProfileInput, resolveProfile } from "./profile";

export async function createUser(
  db: DB,
  input: { email?: string; password?: string; name?: string; isEval?: boolean; profile: ProfileInput },
) {
  const email = (input.email ?? `eval+${randomUUID()}@twiggy.test`).trim().toLowerCase();
  const passwordHash = input.password ? await hashPassword(input.password) : null;
  return db.transaction(async (tx) => {
    const existing = await tx.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
    if (existing.length) throw new AppError("EMAIL_TAKEN", "An account with this email already exists.", 409);
    const [u] = await tx
      .insert(users)
      .values({ email, passwordHash, name: input.name?.trim() || (input.isEval ? "Eval User" : email.split("@")[0]!), isEval: !!input.isEval })
      .returning();
    await tx.insert(userProfiles).values({ userId: u!.id, ...resolveProfile(input.profile) });
    return u!;
  });
}

export async function getProfile(db: DB, userId: string) {
  const [p] = await db.select().from(userProfiles).where(eq(userProfiles.userId, userId)).limit(1);
  if (!p) throw notFound("Profile");
  return p;
}

export async function updateProfile(db: DB, userId: string, profile: ProfileInput) {
  const [p] = await db
    .update(userProfiles)
    .set({ ...resolveProfile(profile), updatedAt: new Date() })
    .where(eq(userProfiles.userId, userId))
    .returning();
  if (!p) throw notFound("Profile");
  return p;
}

export function publicProfile(p: Awaited<ReturnType<typeof getProfile>>) {
  return {
    diet: p.diet,
    allergens: p.allergens,
    city: p.city,
    address: p.address,
    lat: p.lat,
    lng: p.lng,
    budget: p.defaultBudget,
  };
}
