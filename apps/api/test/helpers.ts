import { type AppOptions, createApp } from "../src/app";
import { openDb } from "../src/db/client";
import { seedCatalogue } from "../src/services/seed";

export async function makeTestApp(opts: AppOptions & { seed?: boolean } = {}) {
  const handle = await openDb({ pgliteDir: ":memory:" });
  if (opts.seed) await seedCatalogue(handle.db);
  const app = createApp(handle.db, opts);
  return { ...handle, app };
}

/** A Date for an Indian wall-clock time on 23 Dec 2026. */
export const ist = (hh: number, mm = 0) => new Date(Date.UTC(2026, 11, 23, hh, mm) - 330 * 60_000);

/** A clock tests can move. */
export function fakeClock(start = ist(13)) {
  let t = start.getTime();
  return { now: () => new Date(t), set: (d: Date) => { t = d.getTime(); }, advance: (seconds: number) => { t += seconds * 1000; } };
}
