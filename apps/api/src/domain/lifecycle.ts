/**
 * Order lifecycle as a pure function of elapsed time. Nothing runs in the
 * background: status is worked out when an order is read, so it survives
 * restarts and free-tier sleeping.
 */
export const ORDER_FLOW = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;
export type FlowStatus = (typeof ORDER_FLOW)[number];
export type OrderStatus = FlowStatus | "CANCELLED";

export const CANCELLABLE: readonly OrderStatus[] = ["PLACED", "ACCEPTED", "PREPARING"];
export const isTerminal = (s: OrderStatus) => s === "DELIVERED" || s === "CANCELLED";

export interface Stage { status: FlowStatus; at: Date }

/** When each stage happens. Offsets are simulated minutes; `scale` is real seconds per simulated minute. */
export function schedule(o: { placedAt: Date; prepMinutes: number; etaMinutes: number }, scale: number): Stage[] {
  const outAt = Math.max(3, o.prepMinutes);
  const offsets: Record<FlowStatus, number> = {
    PLACED: 0, ACCEPTED: 1, PREPARING: 2, OUT_FOR_DELIVERY: outAt, DELIVERED: Math.max(outAt + 1, o.etaMinutes),
  };
  return ORDER_FLOW.map((status) => ({ status, at: new Date(o.placedAt.getTime() + offsets[status] * scale * 1000) }));
}

/** Stages after `current` that are already due. Never moves backwards, even if the scale changes between deploys. */
export function dueStages(current: OrderStatus, stages: Stage[], now: Date): Stage[] {
  if (isTerminal(current)) return [];
  const from = ORDER_FLOW.indexOf(current as FlowStatus);
  return stages.filter((s, i) => i > from && s.at <= now);
}
