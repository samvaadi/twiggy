"use client";
import { useState } from "react";
import { rupees } from "@/lib/client";
import { PREVIEW_REQUEST } from "@/lib/genie/policy";
import type { Cart } from "@/lib/types";
import { DietMark } from "./Dish";

interface Props { cart: Cart | null; error: string; busy: boolean; change: (method: string, body?: unknown) => Promise<void>; send: (text: string) => void }

export function CartPanel({ cart, error, busy, change, send }: Props) {
  const [open, setOpen] = useState(false); // small screens only
  const [saving, setSaving] = useState(false);
  const locked = busy || saving;
  const run = async (method: string, body?: unknown) => { setSaving(true); await change(method, body); setSaving(false); };
  const count = cart?.item_count ?? 0;

  return (
    <aside className={`cart${open ? " open" : ""}`} aria-label="Your cart">
      <button type="button" className="cart-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>Cart{count ? ` · ${count} ${count === 1 ? "item" : "items"}` : " is empty"}</span><span>{count ? rupees(cart!.total) : ""}</span>
      </button>
      <div className="cart-body">
        <h2>Your cart</h2>
        {error && <p className="error" role="alert">{error}</p>}
        {!cart?.items.length && !error && <p className="muted">{cart ? "Nothing here yet. Ask Genie, or add dishes from the menu." : "Loading…"}</p>}
        {!!cart?.items.length && (
          <>
            <p className="from">{cart.restaurant?.name}<small>About {cart.eta_minutes} min</small></p>
            <ul className="lines">
              {cart.items.map((i) => (
                <li key={i.dish_id}>
                  <DietMark type={i.veg_type} />
                  <span className="name">{i.name}<small>{rupees(i.unit_price)} each</small></span>
                  <span className="qty">
                    <button type="button" disabled={locked} aria-label={`One less ${i.name}`} onClick={() => run("PATCH", { dish_id: i.dish_id, quantity: i.quantity - 1 })}>−</button>
                    <output>{i.quantity}</output>
                    <button type="button" disabled={locked} aria-label={`One more ${i.name}`} onClick={() => run("PATCH", { dish_id: i.dish_id, quantity: i.quantity + 1 })}>+</button>
                  </span>
                  <span className="amount">{rupees(i.line_total)}</span>
                </li>
              ))}
            </ul>
            <Totals cart={cart} />
            {cart.warnings.map((w) => <p key={w} className="warn">{w}</p>)}
            <button type="button" className="primary wide" disabled={locked} onClick={() => { setOpen(false); send(PREVIEW_REQUEST); }}>Review order</button>
            <button type="button" className="link" disabled={locked} onClick={() => run("DELETE")}>Empty cart</button>
          </>
        )}
      </div>
    </aside>
  );
}

export function Totals({ cart }: { cart: Pick<Cart, "subtotal" | "delivery_fee" | "total"> }) {
  return (
    <dl className="totals">
      {cart.delivery_fee > 0 && <><dt>Items</dt><dd>{rupees(cart.subtotal)}</dd><dt>Delivery</dt><dd>{rupees(cart.delivery_fee)}</dd></>}
      <dt className="total">Total</dt><dd className="total">{rupees(cart.total)}</dd>
    </dl>
  );
}
