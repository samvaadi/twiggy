import express, { type NextFunction, type Request, type Response } from "express";
import type { DB } from "./db/client";
import { AppError } from "./lib/errors";
import { authRouter } from "./routes/auth";
import { evalRouter } from "./routes/eval";
import { meRouter } from "./routes/me";

export interface AppOptions {
  evalTokenEnabled?: boolean;
}

export function createApp(db: DB, opts: AppOptions = {}) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "100kb" }));

  app.get("/health", (_req, res) => {
    res.json({ ok: true });
  });
  app.use("/api/auth", authRouter(db));
  app.use("/api/me", meRouter(db));
  app.use("/api/eval", evalRouter(db, opts.evalTokenEnabled ?? true));

  app.use((_req, res) => {
    res.status(404).json({ error: { code: "NOT_FOUND", message: "Route not found." } });
  });

  // Express 5 forwards rejected promises from async handlers here.
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) {
      res.status(err.status).json({ error: { code: err.code, message: err.message, ...(err.details ?? {}) } });
      return;
    }
    if (err && typeof err === "object" && "type" in err && (err as { type: string }).type === "entity.parse.failed") {
      res.status(400).json({ error: { code: "INVALID_JSON", message: "Request body is not valid JSON." } });
      return;
    }
    console.error(err);
    res.status(500).json({ error: { code: "INTERNAL", message: "Something went wrong." } });
  });

  return app;
}
