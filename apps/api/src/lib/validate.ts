import type { z } from "zod";
import { AppError } from "./errors";

export function parseBody<S extends z.ZodType>(schema: S, body: unknown): z.output<S> {
  const r = schema.safeParse(body ?? {});
  if (!r.success) {
    const issues = r.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
    throw new AppError("VALIDATION_ERROR", issues.map((i) => (i.path ? `${i.path}: ${i.message}` : i.message)).join("; "), 400, { issues });
  }
  return r.data;
}

/** Postgres raises an error on malformed uuids, so check before querying. */
export const isUuid = (s: string) => /^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(s);
