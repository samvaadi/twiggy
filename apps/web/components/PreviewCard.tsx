"use client";
import { useEffect, useState } from "react";
import { rupees } from "@/lib/client";
import { PREVIEW_REQUEST } from "@/lib/genie/policy";
import { quickReplies } from "@/lib/orders";
import type { Cart, Preview } from "@/lib/types";
import { Totals } from "./CartPanel";
import { DietMark } from "./Dish";

const contents = (c: Pick<Cart, "items">) => c.items.map((i) => `${i.dish_id}:${i.quantity}:${i.unit_price}`).sort().join();

function useExpired(at: string): boolean {
  const [expired, setExpired] = useState(() => Date.now() >= Date.parse(at));
  useEffect(() => {
    const left = Date.parse(at) - Date.now();
    if (left <= 0) return setExpired(true);
    const t = setTimeout(() => setExpired(true), left);
    return () => clearTimeout(t);
  }, [at]);
  return expired;
}

/** The bill to agree to. The buttons send ordinary chat messages, so typing "yes" does exactly the same. */
export function PreviewCard({ preview, active, cart, send }: { preview: Preview; active: boolean; cart: Cart | null; send: (text: string) => void }) {
  const expired = useExpired(preview.expires_at);
  const changed = !!cart && contents(cart) !== contents(preview);
  return (
    <section className="bill" aria-label="Order preview">
      <h3>{preview.restaurant?.name}<small>Preview, not ordered yet</small></h3>
      <ul className="lines">
        {preview.items.map((i) => (
          <li key={i.dish_id}><DietMark type={i.veg_type} /><span className="name">{i.name}</span><span>× {i.quantity}</span><span className="amount">{rupees(i.line_total)}</span></li>
        ))}
      </ul>
      <Totals cart={preview} />
      <p className="to">About {preview.eta_minutes} min to {preview.delivery_address}</p>
      {!!preview.not_included?.length && <p className="warn">Not in this order: {preview.not_included.join(", ")}.</p>}
      {preview.over_budget && <p className="warn">Above your usual {rupees(preview.budget)} budget.</p>}
      {active && (expired || changed
        ? <div className="actions"><p className="muted">{changed ? "The cart has changed since this preview." : "This preview has expired."}</p><button type="button" onClick={() => send(PREVIEW_REQUEST)}>Preview again</button></div>
        : (
          <>
            <div className="actions"><button type="button" className="primary" onClick={() => send("Yes, place the order")}>Yes, place the order</button><button type="button" onClick={() => send("No, don't order this")}>Not this</button></div>
            <div className="chips quick" role="group" aria-label="Change it">{quickReplies(preview).map((q) => <button key={q.label} type="button" className="chip" onClick={() => send(q.text)}>{q.label}</button>)}</div>
          </>
        ))}
    </section>
  );
}

/** The second question above ₹2,000. */
export function HighValueCard({ total, active, send }: { total: number; active: boolean; send: (text: string) => void }) {
  return (
    <section className="bill" aria-label="Confirm a large order">
      <h3>This is a large order<small>Not ordered yet</small></h3>
      <p className="big">{rupees(total)}</p>
      {active && <div className="actions"><button type="button" className="primary" onClick={() => send(`Yes, confirm ${rupees(total)}`)}>Yes, order for {rupees(total)}</button><button type="button" onClick={() => send("No, don't order this")}>Don’t order</button></div>}
    </section>
  );
}
