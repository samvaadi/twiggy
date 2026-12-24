/** REST routes for the web app. Thin wrappers over the same services the MCP tools use. */
import { type Request, Router } from "express";
import { z } from "zod";
import { requireAuth } from "../auth/middleware";
import type { Ctx } from "../context";
import { isTerminal } from "../domain/lifecycle";
import { rateLimit } from "../lib/rateLimit";
import { parseBody } from "../lib/validate";
import { addInput, listOrdersInput, menuInput, searchInput, updateInput } from "../schemas";
import { addToCart, clearCart, updateCartItem, viewCart } from "../services/cart";
import { getMenu, searchRestaurants } from "../services/catalog";
import { cancelOrder, listOrders, placeOrder, previewOrder, trackOrder } from "../services/orders";

const STREAM_POLL_MS = 2_000;
const STREAM_MAX_MS = 30 * 60_000;

function authed(ctx: Ctx) {
  const r = Router();
  r.use(requireAuth(ctx.db), rateLimit({ name: "rest", windowMs: 60_000, max: 300, key: (req) => req.user?.id }));
  return r;
}

const NUMERIC = new Set(["max_price", "max_total", "min_rating", "max_eta_minutes", "spice_min", "spice_max", "limit"]);

/** Query strings are text; convert them to the types the shared schemas expect. */
function queryArgs(req: Request): Record<string, unknown> {
  return Object.fromEntries(Object.entries(req.query).map(([k, v]) => {
    if (k === "exclude_allergens") return [k, [v].flat().flatMap((x) => String(x).split(",")).filter(Boolean)];
    if (v === "true" || v === "false") return [k, v === "true"];
    if (NUMERIC.has(k) && typeof v === "string" && v.trim()) return [k, Number(v)];
    return [k, v];
  }));
}

export function restaurantsRouter(ctx: Ctx) {
  const r = authed(ctx);
  r.get("/", async (req, res) => {
    res.json(await searchRestaurants(ctx, req.user!.id, parseBody(searchInput, queryArgs(req))));
  });
  r.get("/:id/menu", async (req, res) => {
    res.json(await getMenu(ctx, req.user!.id, parseBody(menuInput, { ...queryArgs(req), restaurant_id: req.params.id })));
  });
  return r;
}

export function cartRouter(ctx: Ctx) {
  const r = authed(ctx);
  r.get("/", async (req, res) => { res.json(await viewCart(ctx, req.user!.id)); });
  r.post("/", async (req, res) => {
    const b = parseBody(addInput, req.body);
    res.json(await addToCart(ctx, req.user!.id, b.dish_id, b.quantity));
  });
  r.patch("/", async (req, res) => {
    const b = parseBody(updateInput, req.body);
    res.json(await updateCartItem(ctx, req.user!.id, b.dish_id, b.quantity));
  });
  r.delete("/", async (req, res) => { res.json(await clearCart(ctx, req.user!.id)); });
  return r;
}

// confirmation_id is optional here so that leaving it out gives CONFIRMATION_REQUIRED, not a generic validation error.
const placeBody = z.strictObject({ confirmation_id: z.string().max(200).optional(), high_value_ack: z.boolean().optional() });

export function ordersRouter(ctx: Ctx) {
  const r = authed(ctx);
  r.post("/preview", async (req, res) => { res.json(await previewOrder(ctx, req.user!.id)); });
  r.post("/", async (req, res) => {
    const b = parseBody(placeBody, req.body);
    res.status(201).json(await placeOrder(ctx, req.user!.id, b.confirmation_id, b.high_value_ack));
  });
  r.get("/", async (req, res) => {
    res.json(await listOrders(ctx, req.user!.id, parseBody(listOrdersInput, queryArgs(req)).limit));
  });
  r.get("/:id", async (req, res) => { res.json(await trackOrder(ctx, req.user!.id, req.params.id)); });
  r.post("/:id/cancel", async (req, res) => { res.json(await cancelOrder(ctx, req.user!.id, req.params.id!)); });

  /** Server-sent events: one `status` event now and one per change, ending when the order is delivered or cancelled. */
  r.get("/:id/stream", async (req, res) => {
    const userId = req.user!.id;
    const id = req.params.id!;
    let view = await trackOrder(ctx, userId, id); // unknown orders still get a normal 404
    res.writeHead(200, {
      "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no",
    });
    const closed = new AbortController();
    res.on("close", () => closed.abort());
    const send = () => res.write(`event: status\ndata: ${JSON.stringify(view)}\n\n`);
    send();
    const stopAt = Date.now() + STREAM_MAX_MS;
    while (!closed.signal.aborted && !isTerminal(view.status) && Date.now() < stopAt) {
      await new Promise((r) => setTimeout(r, STREAM_POLL_MS));
      if (closed.signal.aborted) return;
      try {
        const next = await trackOrder(ctx, userId, id);
        const changed = next.status !== view.status;
        view = next;
        if (changed) send(); else res.write(": keep-alive\n\n");
      } catch (e) {
        console.warn("Order stream read failed, retrying:", (e as Error).message);
      }
    }
    res.end();
  });
  return r;
}
