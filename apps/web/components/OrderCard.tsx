"use client";
import { useEffect, useState } from "react";
import { call, rupees } from "@/lib/client";
import type { Order } from "@/lib/types";

const STAGES = [["PLACED", "Placed"], ["ACCEPTED", "Accepted"], ["PREPARING", "Preparing"], ["OUT_FOR_DELIVERY", "On the way"], ["DELIVERED", "Delivered"]] as const;
const finished = (o: Order) => o.status === "DELIVERED" || o.status === "CANCELLED";

/** Follows one order. The server pushes each status change over SSE, so nothing here polls. */
export function OrderCard({ initial }: { initial: Order }) {
  const [order, setOrder] = useState(initial);
  const [error, setError] = useState("");
  const url = `/api/twiggy/orders/${encodeURIComponent(initial.order_id)}`;

  useEffect(() => {
    const events = new EventSource(`${url}/stream`); // reconnects by itself when a connection ends early
    events.addEventListener("status", (e) => {
      const next = JSON.parse((e as MessageEvent<string>).data) as Order;
      setOrder(next);
      if (finished(next)) events.close();
    });
    return () => events.close();
  }, [url]);

  const cancel = () => call<Order>(`${url}/cancel`, "POST").then((o) => { setOrder(o); setError(""); }, (e: Error) => setError(e.message));
  const reached = STAGES.findIndex(([s]) => s === order.status);

  return (
    <section className="order" aria-label={`Order from ${order.restaurant.name}`}>
      <h3>{order.restaurant.name}<small>{order.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")} · {rupees(order.total)}</small></h3>
      {order.status !== "CANCELLED" && (
        <ol className="stages">{STAGES.map(([s, label], i) => <li key={s} className={i < reached || order.status === "DELIVERED" ? "past" : i === reached ? "now" : ""} aria-current={i === reached ? "step" : undefined}>{label}</li>)}</ol>
      )}
      <p role="status">{order.message}</p>
      {error && <p className="error" role="alert">{error}</p>}
      {order.can_cancel && <button type="button" className="link" onClick={cancel}>Cancel order</button>}
    </section>
  );
}
