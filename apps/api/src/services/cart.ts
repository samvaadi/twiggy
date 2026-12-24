import { and, eq, sql } from "drizzle-orm";
import { closedReason, type Ctx, feeFor, restaurantOpenState } from "../context";
import type { DB } from "../db/client";
import { cartItems, carts, dishes, type OrderLine, restaurants } from "../db/schema";
import { isCanonical } from "../domain/allergens";
import { haversineKm, travelMinutes } from "../domain/geo";
import { checkDish, HIGH_VALUE_THRESHOLD } from "../domain/guardrails";
import { AppError } from "../lib/errors";
import { type CartOutput, MAX_QTY } from "../schemas";
import { type Dish, getDish, type Profile, type Restaurant, safeAlternatives } from "./catalog";
import { getProfile } from "./users";

export interface CartState { version: number; restaurant: Restaurant | null; items: Array<{ d: Dish; quantity: number }> }

/**
 * Loads the cart. With `lock`, the cart row is created if missing and locked
 * until the transaction ends, so two changes (or a change and a placement)
 * for one user can never interleave.
 */
export async function loadCart(db: DB, userId: string, lock = false): Promise<CartState> {
  if (lock) await db.insert(carts).values({ userId }).onConflictDoNothing();
  const q = db.select().from(carts).where(eq(carts.userId, userId));
  const [cart] = lock ? await q.for("update") : await q;
  if (!cart) return { version: 0, restaurant: null, items: [] };
  const items = await db.select({ d: dishes, quantity: cartItems.quantity }).from(cartItems)
    .innerJoin(dishes, eq(dishes.id, cartItems.dishId)).where(eq(cartItems.userId, userId)).orderBy(dishes.id);
  const [restaurant] = cart.restaurantId ? await db.select().from(restaurants).where(eq(restaurants.id, cart.restaurantId)) : [];
  return { version: cart.version, restaurant: restaurant ?? null, items };
}

export interface Quote { lines: OrderLine[]; subtotal: number; fee: number; total: number; prep: number; eta: number }

/** Prices always come from the database, never from the caller. */
export function quoteCart(ctx: Ctx, cart: CartState, profile: Profile): Quote {
  const lines = cart.items.map(({ d, quantity }) => ({
    dishId: d.id, name: d.name, unitPrice: d.price, quantity, lineTotal: d.price * quantity,
  }));
  const subtotal = lines.reduce((s, l) => s + l.lineTotal, 0);
  if (!cart.restaurant || !lines.length) return { lines, subtotal, fee: 0, total: subtotal, prep: 0, eta: 0 };
  const km = haversineKm(cart.restaurant, profile);
  const fee = feeFor(ctx, km);
  const prep = Math.max(...cart.items.map((i) => i.d.prepMinutes));
  return { lines, subtotal, fee, total: subtotal + fee, prep, eta: prep + travelMinutes(km) };
}

/** Throws if this user may not order this dish from this restaurant now. Used on add, preview and place. */
export function assertOrderable(ctx: Ctx, profile: Profile, r: Restaurant, d: Dish): void {
  const violations = checkDish(profile, d);
  if (violations.length) {
    // The allergen is the more serious reason, so it decides the code.
    const main = violations.find((v) => v.code === "ALLERGEN_VIOLATION") ?? violations[0]!;
    throw new AppError(main.code, `${violations.map((v) => v.message).join(" ")} It cannot be ordered.`, 422, { dish_id: d.id });
  }
  if (r.city !== profile.city) {
    throw new AppError("OUT_OF_CITY", `${r.name} is in ${r.city} and does not deliver to ${profile.city}.`, 422);
  }
  const open = restaurantOpenState(ctx, r);
  if (!open.open) throw new AppError("RESTAURANT_CLOSED", `${closedReason(r.name, open)} It cannot take orders.`, 409, { restaurant_id: r.id });
}

export function cartView(ctx: Ctx, cart: CartState, profile: Profile, message?: string): CartOutput {
  const q = quoteCart(ctx, cart, profile);
  const warnings: string[] = [];
  const overBudget = q.total > profile.defaultBudget;
  const highValue = q.total > HIGH_VALUE_THRESHOLD;
  if (overBudget) warnings.push(`The total ₹${q.total} is above the user's budget of ₹${profile.defaultBudget}. Tell the user before ordering.`);
  if (highValue) warnings.push(`The total is above ₹${HIGH_VALUE_THRESHOLD}, so the user must confirm twice.`);
  for (const { d } of cart.items) {
    try {
      assertOrderable(ctx, profile, cart.restaurant!, d);
    } catch (e) {
      const text = (e as Error).message;
      if (!warnings.includes(text)) warnings.push(text);
    }
  }
  const unlabelled = cart.items.length ? profile.allergens.filter((a) => !isCanonical(a)) : [];
  if (unlabelled.length) warnings.push(`Menus carry no allergen label for ${unlabelled.join(", ")}; only dish names were checked. Tell the user to confirm with the restaurant.`);
  const count = cart.items.reduce((s, i) => s + i.quantity, 0);
  return {
    message: message ?? (count ? `${count} item(s) from ${cart.restaurant!.name}, total ₹${q.total}${q.fee ? ` including ₹${q.fee} delivery` : ""}.` : "The cart is empty."),
    restaurant: cart.restaurant ? { restaurant_id: cart.restaurant.id, name: cart.restaurant.name } : null,
    items: cart.items.map(({ d, quantity }) => ({
      dish_id: d.id, name: d.name, quantity, unit_price: d.price, line_total: d.price * quantity,
      veg_type: d.vegType, spice_level: d.spiceLevel, allergens: d.allergens,
    })),
    item_count: count, subtotal: q.subtotal, delivery_fee: q.fee, total: q.total, eta_minutes: q.eta,
    budget: profile.defaultBudget, over_budget: overBudget, high_value: highValue, warnings,
  };
}

export async function viewCart(ctx: Ctx, userId: string): Promise<CartOutput> {
  return cartView(ctx, await loadCart(ctx.db, userId), await getProfile(ctx.db, userId));
}

/** Runs one cart change under the cart lock and bumps the version, which invalidates earlier confirmations. */
async function changeCart(ctx: Ctx, userId: string, change: (tx: DB, cart: CartState, profile: Profile) => Promise<string>): Promise<CartOutput> {
  return ctx.db.transaction(async (tx) => {
    const profile = await getProfile(tx, userId);
    const did = await change(tx, await loadCart(tx, userId, true), profile);
    const [left] = await tx.select({ n: sql<number>`count(*)::int` }).from(cartItems).where(eq(cartItems.userId, userId));
    await tx.update(carts).set({
      version: sql`${carts.version} + 1`, updatedAt: ctx.now(), ...(left!.n === 0 ? { restaurantId: null } : {}),
    }).where(eq(carts.userId, userId));
    const cart = await loadCart(tx, userId);
    const view = cartView(ctx, cart, profile);
    return { ...view, message: `${did} ${view.message}` };
  });
}

export async function addToCart(ctx: Ctx, userId: string, id: string, quantity: number): Promise<CartOutput> {
  const wanted = await getDish(ctx.db, id);
  const dishId = wanted.d.id;
  try {
    return await changeCart(ctx, userId, async (tx, cart, profile) => {
      assertOrderable(ctx, profile, wanted.r, wanted.d);
      if (cart.restaurant && cart.items.length && cart.restaurant.id !== wanted.r.id) {
        throw new AppError("CART_RESTAURANT_MISMATCH",
          `The cart has dishes from ${cart.restaurant.name}, and one order can only come from one restaurant. Ask the user whether to replace the cart; if yes, call clear_cart and add this dish again.`, 409,
          { cart_restaurant_id: cart.restaurant.id, dish_restaurant_id: wanted.r.id });
      }
      const total = (cart.items.find((i) => i.d.id === dishId)?.quantity ?? 0) + quantity;
      if (total > MAX_QTY) throw new AppError("QUANTITY_LIMIT", `At most ${MAX_QTY} of one dish per order; this would make ${total}.`, 422);
      await tx.update(carts).set({ restaurantId: wanted.r.id }).where(eq(carts.userId, userId));
      await tx.insert(cartItems).values({ userId, dishId, quantity: total })
        .onConflictDoUpdate({ target: [cartItems.userId, cartItems.dishId], set: { quantity: total } });
      return `Added ${quantity} × ${wanted.d.name}.`;
    });
  } catch (e) {
    // A refusal should help: attach dishes the user can order instead.
    if (e instanceof AppError && ["ALLERGEN_VIOLATION", "DIET_VIOLATION", "RESTAURANT_CLOSED"].includes(e.code)) {
      const alternatives = await safeAlternatives(ctx, ctx.db, await getProfile(ctx.db, userId), wanted);
      throw new AppError(e.code, e.message, e.status, { ...e.details, safe_alternatives: alternatives });
    }
    throw e;
  }
}

/** Sets a quantity. 0 removes the dish. */
export async function updateCartItem(ctx: Ctx, userId: string, id: string, quantity: number): Promise<CartOutput> {
  return changeCart(ctx, userId, async (tx, cart, profile) => {
    const item = cart.items.find((i) => i.d.id.toLowerCase() === id.toLowerCase());
    if (!item) throw new AppError("NOT_IN_CART", `${id} is not in the cart. Use add_to_cart to add it.`, 404);
    const row = and(eq(cartItems.userId, userId), eq(cartItems.dishId, item.d.id));
    if (quantity === 0) {
      await tx.delete(cartItems).where(row);
      return `Removed ${item.d.name}.`;
    }
    if (quantity > MAX_QTY) throw new AppError("QUANTITY_LIMIT", `At most ${MAX_QTY} of one dish per order.`, 422);
    assertOrderable(ctx, profile, cart.restaurant!, item.d);
    await tx.update(cartItems).set({ quantity }).where(row);
    return `${item.d.name} is now × ${quantity}.`;
  });
}

export async function clearCart(ctx: Ctx, userId: string): Promise<CartOutput> {
  return changeCart(ctx, userId, async (tx) => {
    await tx.delete(cartItems).where(eq(cartItems.userId, userId));
    return "Cart cleared.";
  });
}
