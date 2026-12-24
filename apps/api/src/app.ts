import express, { type NextFunction, type Request, type Response } from "express";
import { type Ctx, makeCtx } from "./context";
import type { DB } from "./db/client";
import { cors } from "./lib/cors";
import { AppError } from "./lib/errors";
import { mcpRouter } from "./mcp/router";
import { authRouter } from "./routes/auth";
import { cartRouter, ordersRouter, restaurantsRouter } from "./routes/commerce";
import { evalRouter } from "./routes/eval";
import { home } from "./routes/home";
import { meRouter } from "./routes/me";
import { loadCities } from "./services/profile";

export interface AppOptions extends Partial<Omit<Ctx, "db">> {
  evalTokenEnabled?: boolean;
}

export function createApp(db: DB, opts: AppOptions = {}) {
  const app = express();
  const ctx = makeCtx(db, opts);
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use(cors);
  app.use(express.json({ limit: "100kb" }));

  app.get("/", home);
  app.get("/health", (_req, res) => {
    res.json({ ok: true });
  });
  // Public: the sign-up form needs the list before there is an account.
  app.get("/api/cities", async (_req, res) => {
    res.json({ cities: [...(await loadCities(db)).keys()] });
  });
  app.use("/api/auth", authRouter(db));
  app.use("/api/me", meRouter(db));
  app.use("/api/eval", evalRouter(db, opts.evalTokenEnabled ?? true));
  app.use("/api/restaurants", restaurantsRouter(ctx));
  app.use("/api/cart", cartRouter(ctx));
  app.use("/api/orders", ordersRouter(ctx));
  app.use("/mcp", mcpRouter(ctx));

  app.use((_req, res) => {
    res.status(404).json({ error: { code: "NOT_FOUND", message: "Route not found." } });
  });

  // Express 5 forwards rejected promises from async handlers here.
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(err); // mid-stream: let Express close the connection
    if (err instanceof AppError) {
      if (err.status === 401) res.setHeader("WWW-Authenticate", 'Bearer realm="twiggy"');
      res.status(err.status).json({ error: { code: err.code, message: err.message, ...(err.details ?? {}) } });
      return;
    }
    if (err && typeof err === "object" && "type" in err && (err as { type: string }).type === "entity.parse.failed") {
      res.status(400).json({ error: { code: "INVALID_JSON", message: "Request body is not valid JSON." } });
      return;
    }
    const status = (err as { status?: unknown } | null)?.status;
    if (typeof status === "number" && status >= 400 && status < 500) { // e.g. body too large
      res.status(status).json({ error: { code: "BAD_REQUEST", message: (err as Error).message } });
      return;
    }
    console.error(err);
    res.status(500).json({ error: { code: "INTERNAL", message: "Something went wrong." } });
  });

  return app;
}
