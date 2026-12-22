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
