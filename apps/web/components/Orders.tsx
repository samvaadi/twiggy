"use client";
import { useCallback, useEffect, useState } from "react";
import { call, rupees } from "@/lib/client";
import { PREVIEW_REQUEST } from "@/lib/genie/policy";
import { isActive, type PastOrder, reorderProblem } from "@/lib/orders";
import type { Cart, Order, Orders as OrderList } from "@/lib/types";
import type { MenuOutput } from "../../api/src/schemas";
import { OrderCard } from "./OrderCard";

const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

interface Props { cart: Cart | null; busy: boolean; onCart: (cart: Cart) => void; send: (text: string) => void }

/** Orders on their way, followed live, and past ones to repeat. Loaded each time the tab opens. */
export function Orders({ cart, busy, onCart, send }: Props) {
  const [active, setActive] = useState<Order[]>([]);
  const [past, setPast] = useState<PastOrder[] | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const { orders } = await call<OrderList>("/api/twiggy/orders?limit=20");
      setActive(await Promise.all(orders.filter(isActive).map((o) => call<Order>(`/api/twiggy/orders/${encodeURIComponent(o.order_id)}`))));
      setPast(orders.filter((o) => !isActive(o)));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  return (
    <section className="orders" aria-label="Your orders">
      <h1>Your orders</h1>
      {error && <div className="error" role="alert"><p>{error}</p><button type="button" className="link" onClick={load}>Try again</button></div>}
      {!past && !error && <p className="muted" role="status">Loading…</p>}
      {active.length > 0 && <><h2>On the way</h2>{active.map((o) => <OrderCard key={o.order_id} initial={o} />)}</>}
      {past && past.length > 0 && <><h2>Past orders</h2><ul className="past-orders">{past.map((o) => <Past key={o.order_id} order={o} cart={cart} busy={busy} onCart={onCart} send={send} />)}</ul></>}
      {past && !past.length && !active.length && <p className="muted">No orders yet. Your orders will appear here, ready to repeat.</p>}
    </section>
  );
}

function Past({ order, cart, busy, onCart, send }: { order: PastOrder } & Props) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [asking, setAsking] = useState(false);

  /** Fills the cart, then lets Genie show the preview. Nothing is ordered without the usual yes. */
  async function reorder() {
    setSaving(true);
    setError("");
    setAsking(false);
    try {
      const menu = await call<MenuOutput>(`/api/twiggy/restaurants/${encodeURIComponent(order.restaurant.restaurant_id)}/menu`);
      const problem = reorderProblem(menu, order.items);
      if (problem) return setError(problem);
      let next = await call<Cart>("/api/twiggy/cart", "DELETE");
      for (const i of order.items) next = await call<Cart>("/api/twiggy/cart", "POST", { dish_id: i.dish_id, quantity: i.quantity });
      onCart(next);
      send(PREVIEW_REQUEST);
    } catch (e) {
      setError((e as Error).message);
      call<Cart>("/api/twiggy/cart").then(onCart, () => {});
    } finally {
      setSaving(false);
    }
  }

  return (
    <li>
      <div className="name">{order.restaurant.name}<small>{order.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")}</small>
        <small>{when(order.placed_at)} · {rupees(order.total)} · {order.status === "CANCELLED" ? "Cancelled" : "Delivered"}</small></div>
      {!asking && <button type="button" disabled={busy || saving} aria-label={`Reorder from ${order.restaurant.name}, ${when(order.placed_at)}`} onClick={() => (cart?.items.length ? setAsking(true) : reorder())}>{saving ? "Adding…" : "Reorder"}</button>}
      {asking && <div className="dish-other" role="alert">This replaces the food in your cart.
        <span className="actions"><button type="button" disabled={busy} onClick={reorder}>Replace</button><button type="button" className="link" onClick={() => setAsking(false)}>Keep my cart</button></span></div>}
      {error && <p className="error" role="alert">{error}</p>}
    </li>
  );
}
