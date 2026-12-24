import { createHash, randomBytes } from "node:crypto";
import { and, asc, desc, eq, ne } from "drizzle-orm";
import type { Ctx } from "../context";
import type { DB } from "../db/client";
import { cartItems, carts, orderConfirmations, orderEvents, orders, restaurants } from "../db/schema";
import { HIGH_VALUE_THRESHOLD } from "../domain/guardrails";
import { CANCELLABLE, dueStages, isTerminal, type OrderStatus, schedule } from "../domain/lifecycle";
import { AppError, notFound } from "../lib/errors";
import { isUuid } from "../lib/validate";
import type { ListOrdersOutput, OrderOutput, PreviewOutput } from "../schemas";
import { assertOrderable, type CartState, cartView, loadCart, type Quote, quoteCart } from "./cart";
import type { Profile } from "./catalog";
import { getProfile } from "./users";

export const CONFIRMATION_TTL_MS = 5 * 60_000;

type OrderRow = typeof orders.$inferSelect;

/** Fingerprint of everything the user agreed to: dishes, quantities, prices, fee and delivery address. */
function fingerprint(cart: CartState, q: Quote, profile: Profile): string {
  const lines = q.lines.map((l) => `${l.dishId}:${l.quantity}:${l.unitPrice}`).sort();
  return createHash("sha256").update(JSON.stringify([cart.restaurant?.id, lines, q.fee, profile.address])).digest("hex");
}

function assertCartOrderable(ctx: Ctx, cart: CartState, profile: Profile): void {
  if (!cart.restaurant || !cart.items.length) throw new AppError("CART_EMPTY", "The cart is empty. Add a dish first.", 409);
  for (const { d } of cart.items) assertOrderable(ctx, profile, cart.restaurant, d);
}

export async function previewOrder(ctx: Ctx, userId: string): Promise<PreviewOutput> {
  return ctx.db.transaction(async (tx) => {
    const profile = await getProfile(tx, userId);
    const cart = await loadCart(tx, userId, true);
    assertCartOrderable(ctx, cart, profile);
    const q = quoteCart(ctx, cart, profile);
    const now = ctx.now();
    const id = `conf_${randomBytes(24).toString("base64url")}`;
    const expiresAt = new Date(now.getTime() + CONFIRMATION_TTL_MS);
    const highValue = q.total > HIGH_VALUE_THRESHOLD;
    await tx.insert(orderConfirmations).values({
      id, userId, restaurantId: cart.restaurant!.id, cartVersion: cart.version, cartHash: fingerprint(cart, q, profile),
      lines: q.lines, subtotal: q.subtotal, deliveryFee: q.fee, total: q.total, prepMinutes: q.prep, etaMinutes: q.eta,
      requiresHighValueAck: highValue, createdAt: now, expiresAt,
    });
    return {
      ...cartView(ctx, cart, profile, `Preview only, nothing is ordered yet. Total ₹${q.total}, about ${q.eta} minutes, to ${profile.address}.`),
      confirmation_id: id, expires_at: expiresAt.toISOString(), delivery_address: profile.address, requires_high_value_ack: highValue,
      next_step: "Show the items, total, delivery time and address to the user and ask for an explicit yes. Call place_order only after they agree."
        + (q.total > profile.defaultBudget ? ` Point out that it is above their ₹${profile.defaultBudget} budget.` : "")
        + (highValue ? ` Because the total is above ₹${HIGH_VALUE_THRESHOLD}, place_order will ask for a second yes.` : ""),
    };
  });
}

type PlaceResult = { order: OrderRow; restaurantName: string } | { askAgain: number };

/**
 * The only way an order is created. Every condition is checked in one
 * transaction holding the cart lock, so concurrent calls cannot place twice.
 */
export async function placeOrder(ctx: Ctx, userId: string, confirmationId: string | undefined, highValueAck = false): Promise<OrderOutput> {
  if (!confirmationId) throw new AppError("CONFIRMATION_REQUIRED", "Call preview_order first, show the preview to the user, then pass its confirmation_id.", 400);

  const result = await ctx.db.transaction(async (tx): Promise<PlaceResult> => {
    const cart = await loadCart(tx, userId, true);
    // Another user's id gets the same answer as an unknown one, so nothing leaks.
    const [conf] = await tx.select().from(orderConfirmations)
      .where(and(eq(orderConfirmations.id, confirmationId), eq(orderConfirmations.userId, userId))).for("update");
    if (!conf) throw new AppError("CONFIRMATION_INVALID", "This confirmation id is not valid. Call preview_order to get a new one.", 409);
    const now = ctx.now();
    if (conf.usedAt) {
      const [done] = await tx.select({ id: orders.id }).from(orders).where(eq(orders.confirmationId, conf.id));
      throw new AppError("CONFIRMATION_USED", "This confirmation was already used, so the order exists. Do not place it again; use track_order.", 409, { order_id: done?.id });
    }
    if (conf.expiresAt <= now) throw new AppError("CONFIRMATION_EXPIRED", "This confirmation expired. Call preview_order again and show the user the new preview.", 409);

    const profile = await getProfile(tx, userId);
    const q = quoteCart(ctx, cart, profile);
    if (cart.version !== conf.cartVersion || fingerprint(cart, q, profile) !== conf.cartHash) {
      throw new AppError("CART_CHANGED", "The cart, a price or the address changed after the preview. Call preview_order again and show the user the new preview.", 409);
    }
    assertCartOrderable(ctx, cart, profile);

    // The first attempt is always sent back, even with the flag set: an acknowledgement
    // counts only after the server has asked for it. Returned, not thrown, so it commits.
    if (conf.requiresHighValueAck && !(highValueAck && conf.highValueChallengedAt)) {
      if (!conf.highValueChallengedAt) {
        await tx.update(orderConfirmations).set({ highValueChallengedAt: now }).where(eq(orderConfirmations.id, conf.id));
      }
      return { askAgain: conf.total };
    }

    await tx.update(orderConfirmations).set({ usedAt: now }).where(eq(orderConfirmations.id, conf.id));
    const [order] = await tx.insert(orders).values({
      userId, restaurantId: conf.restaurantId, confirmationId: conf.id, lines: conf.lines, subtotal: conf.subtotal,
      deliveryFee: conf.deliveryFee, total: conf.total, prepMinutes: conf.prepMinutes, etaMinutes: conf.etaMinutes,
      deliveryAddress: profile.address, placedAt: now, statusUpdatedAt: now,
    }).returning();
    await tx.insert(orderEvents).values({ orderId: order!.id, status: "PLACED", at: now });
    await tx.delete(cartItems).where(eq(cartItems.userId, userId));
    await tx.update(carts).set({ restaurantId: null, version: cart.version + 1, updatedAt: now }).where(eq(carts.userId, userId));
    return { order: order!, restaurantName: cart.restaurant!.name };
  });

  if ("askAgain" in result) {
    throw new AppError("HIGH_VALUE_CONFIRMATION_REQUIRED",
      `Nothing is ordered yet. The total is ₹${result.askAgain}, above ₹${HIGH_VALUE_THRESHOLD}. Ask the user to confirm this amount again. If they say yes, call place_order with the same confirmation_id and high_value_ack=true.`,
      409, { total: result.askAgain, threshold: HIGH_VALUE_THRESHOLD });
  }
  return orderView(ctx, ctx.db, result.order, result.restaurantName);
}

// ---------- Reading, tracking, cancelling ----------

/** Writes the stages that have become due. Safe to run concurrently and repeatedly. */
async function advance(ctx: Ctx, tx: DB, o: OrderRow): Promise<OrderRow> {
  const due = dueStages(o.status, schedule(o, ctx.simTimeScale), ctx.now());
  const last = due.at(-1);
  if (!last) return o;
  await tx.insert(orderEvents).values(due.map((s) => ({ orderId: o.id, status: s.status, at: s.at }))).onConflictDoNothing();
  const [row] = await tx.update(orders).set({ status: last.status, statusUpdatedAt: last.at }).where(eq(orders.id, o.id)).returning();
  return row!;
}

async function findOrder(db: DB, userId: string, orderId: string | undefined) {
  if (orderId !== undefined && !isUuid(orderId)) throw notFound(`Order ${orderId}`);
  const [row] = await db.select({ o: orders, name: restaurants.name }).from(orders)
    .innerJoin(restaurants, eq(restaurants.id, orders.restaurantId))
    .where(and(eq(orders.userId, userId), orderId ? eq(orders.id, orderId) : undefined))
    .orderBy(desc(orders.placedAt)).limit(1);
  if (!row) throw orderId ? notFound(`Order ${orderId}`) : new AppError("NO_ORDERS", "The user has no orders yet.", 404);
  return row;
}

/** Re-reads the order under a lock and advances it, so tracking and cancelling cannot race. */
async function lockAndAdvance(ctx: Ctx, tx: DB, id: string): Promise<OrderRow> {
  const [o] = await tx.select().from(orders).where(eq(orders.id, id)).for("update");
  return advance(ctx, tx, o!);
}

async function refresh(ctx: Ctx, o: OrderRow): Promise<OrderRow> {
  if (!dueStages(o.status, schedule(o, ctx.simTimeScale), ctx.now()).length) return o; // common case: no write
  return ctx.db.transaction((tx) => lockAndAdvance(ctx, tx, o.id));
}

const STATUS_TEXT: Record<OrderStatus, string> = {
  PLACED: "Order placed. Waiting for the restaurant to accept it.",
  ACCEPTED: "The restaurant accepted the order.",
  PREPARING: "The food is being prepared.",
  OUT_FOR_DELIVERY: "The order is out for delivery.",
  DELIVERED: "The order was delivered.",
  CANCELLED: "The order was cancelled.",
};

async function orderView(ctx: Ctx, db: DB, o: OrderRow, restaurantName: string): Promise<OrderOutput> {
  const history = await db.select({ status: orderEvents.status, at: orderEvents.at }).from(orderEvents)
    .where(eq(orderEvents.orderId, o.id)).orderBy(asc(orderEvents.at));
  const deliveredAt = schedule(o, ctx.simTimeScale).at(-1)!.at.getTime();
  const remaining = isTerminal(o.status) ? 0 : Math.max(1, Math.ceil((deliveredAt - ctx.now().getTime()) / 1000 / ctx.simTimeScale));
  return {
    message: `${STATUS_TEXT[o.status]}${remaining ? ` About ${remaining} minute(s) to go.` : ""}`,
    order_id: o.id, status: o.status, restaurant: { restaurant_id: o.restaurantId, name: restaurantName },
    items: o.lines.map((l) => ({ dish_id: l.dishId, name: l.name, quantity: l.quantity, unit_price: l.unitPrice, line_total: l.lineTotal })),
    subtotal: o.subtotal, delivery_fee: o.deliveryFee, total: o.total, delivery_address: o.deliveryAddress,
    placed_at: o.placedAt.toISOString(), eta_minutes: o.etaMinutes, minutes_remaining: remaining,
    can_cancel: CANCELLABLE.includes(o.status), history: history.map((h) => ({ status: h.status, at: h.at.toISOString() })),
  };
}

/** The given order, or the latest one. */
export async function trackOrder(ctx: Ctx, userId: string, orderId?: string): Promise<OrderOutput> {
  const { o, name } = await findOrder(ctx.db, userId, orderId);
  return orderView(ctx, ctx.db, await refresh(ctx, o), name);
}

export async function cancelOrder(ctx: Ctx, userId: string, orderId: string): Promise<OrderOutput> {
  const found = await findOrder(ctx.db, userId, orderId);
  // The status reached is committed even when cancelling is refused, so the error is thrown afterwards.
  const { row, cancelled } = await ctx.db.transaction(async (tx) => {
    const o = await lockAndAdvance(ctx, tx, found.o.id);
    if (!CANCELLABLE.includes(o.status)) return { row: o, cancelled: false };
    const now = ctx.now();
    await tx.insert(orderEvents).values({ orderId: o.id, status: "CANCELLED", at: now });
    const [c] = await tx.update(orders).set({ status: "CANCELLED", statusUpdatedAt: now }).where(eq(orders.id, o.id)).returning();
    return { row: c!, cancelled: true };
  });
  if (!cancelled) throw new AppError("CANNOT_CANCEL", `${STATUS_TEXT[row.status]} It can no longer be cancelled.`, 409, { status: row.status });
  return orderView(ctx, ctx.db, row, found.name);
}

export async function listOrders(ctx: Ctx, userId: string, limit: number): Promise<ListOrdersOutput> {
  const recent = await ctx.db.select({ o: orders, name: restaurants.name }).from(orders)
    .innerJoin(restaurants, eq(restaurants.id, orders.restaurantId))
    .where(eq(orders.userId, userId)).orderBy(desc(orders.placedAt)).limit(limit);
  const list = await Promise.all(recent.map(async ({ o, name }) => ({ o: await refresh(ctx, o), name })));
  const usual = await usualOrder(ctx, userId);
  return {
    message: list.length ? `${list.length} recent order(s).${usual ? ` Usual place: ${usual.restaurant_name}.` : ""}` : "No past orders.",
    orders: list.map(({ o, name }) => ({
      order_id: o.id, status: o.status, restaurant: { restaurant_id: o.restaurantId, name },
      items: o.lines.map((l) => ({ dish_id: l.dishId, name: l.name, quantity: l.quantity })), total: o.total, placed_at: o.placedAt.toISOString(),
    })),
    usual,
  };
}

/** "Your usual": the most frequent restaurant in the last 50 uncancelled orders, and the top dishes there. */
async function usualOrder(ctx: Ctx, userId: string): Promise<ListOrdersOutput["usual"]> {
  const past = await ctx.db.select({ rid: orders.restaurantId, name: restaurants.name, lines: orders.lines }).from(orders)
    .innerJoin(restaurants, eq(restaurants.id, orders.restaurantId))
    .where(and(eq(orders.userId, userId), ne(orders.status, "CANCELLED"))).orderBy(desc(orders.placedAt)).limit(50);
  if (!past.length) return null;
  const counts = new Map<string, number>();
  for (const p of past) counts.set(p.rid, (counts.get(p.rid) ?? 0) + 1);
  const [rid, times] = [...counts].sort((a, b) => b[1] - a[1])[0]!; // ties go to the most recent
  const there = past.filter((p) => p.rid === rid);
  const dishes = new Map<string, { name: string; orders: number; qty: number }>();
  for (const l of there.flatMap((p) => p.lines)) {
    const d = dishes.get(l.dishId) ?? { name: l.name, orders: 0, qty: 0 };
    dishes.set(l.dishId, { name: l.name, orders: d.orders + 1, qty: d.qty + l.quantity });
  }
  return {
    restaurant_id: rid, restaurant_name: there[0]!.name, times_ordered: times,
    dishes: [...dishes].sort((a, b) => b[1].orders - a[1].orders).slice(0, 3)
      .map(([id, d]) => ({ dish_id: id, name: d.name, usual_quantity: Math.round(d.qty / d.orders) })),
  };
}
