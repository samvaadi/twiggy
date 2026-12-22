import { createApp } from "../src/app";
import { openDb } from "../src/db/client";
import { seedCatalogue } from "../src/services/seed";

export async function makeTestApp(opts: { seed?: boolean } = {}) {
  const handle = await openDb({ pgliteDir: ":memory:" });
  if (opts.seed) await seedCatalogue(handle.db);
  const app = createApp(handle.db);
  return { ...handle, app };
}
