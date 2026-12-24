import "dotenv/config";

export const config = {
  databaseUrl: process.env.DATABASE_URL || undefined,
  pgliteDir: process.env.PGLITE_DIR || ".pglite",
  port: Number(process.env.PORT || 8080),
  evalTokenEnabled: (process.env.EVAL_TOKEN_ENABLED ?? "true") !== "false",
  /** Real seconds per simulated minute: 5 means a 30-minute delivery takes 2.5 minutes. */
  simTimeScale: positive(process.env.SIM_TIME_SCALE, 5),
  /** Neither the brief nor the dataset has a delivery fee, so none is charged unless this is "true". */
  deliveryFeeEnabled: process.env.DELIVERY_FEE_ENABLED === "true",
  /** "false" ignores opening hours (is_open=false still blocks), for demos and tests run at night. */
  enforceOpenHours: (process.env.ENFORCE_OPEN_HOURS ?? "true") !== "false",
};

function positive(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}
