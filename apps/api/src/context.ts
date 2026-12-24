import type { DB } from "./db/client";
import { deliveryFee } from "./domain/pricing";
import { openState, type OpenState } from "./domain/hours";

/** Everything the services need. Tests inject the clock, the simulator speed and the opening-hours rule. */
export interface Ctx {
  db: DB;
  now: () => Date;
  /** Real seconds per simulated minute. */
  simTimeScale: number;
  enforceOpenHours: boolean;
  deliveryFeeEnabled: boolean;
}

export function makeCtx(db: DB, opts: Partial<Omit<Ctx, "db">> = {}): Ctx {
  return {
    db,
    now: opts.now ?? (() => new Date()),
    simTimeScale: opts.simTimeScale ?? 5,
    enforceOpenHours: opts.enforceOpenHours ?? true,
    deliveryFeeEnabled: opts.deliveryFeeEnabled ?? false,
  };
}

export const feeFor = (ctx: Ctx, km: number) => (ctx.deliveryFeeEnabled ? deliveryFee(km) : 0);

export function restaurantOpenState(ctx: Ctx, r: { isOpen: boolean; openHours: string }): OpenState {
  if (!ctx.enforceOpenHours) return r.isOpen ? { open: true } : { open: false, reason: "CLOSED_TODAY" };
  return openState(r, ctx.now());
}

export function closedReason(name: string, s: OpenState): string {
  if (s.open) return "";
  return s.reason === "CLOSED_TODAY" ? `${name} is closed today.` : `${name} is closed right now and opens at ${s.opensAt} IST.`;
}
