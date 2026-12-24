import { createApp } from "./app";
import { config } from "./config";
import { openDb } from "./db/client";
import { catalogueIsEmpty, seedCatalogue } from "./services/seed";

// One failed background promise must not take the whole service down.
process.on("unhandledRejection", (e) => console.error("Unhandled rejection:", e));

/** A sleeping Neon database can refuse the first connection, so retry before giving up. */
async function openWithRetry(attempts = 5) {
  for (let i = 1; ; i++) {
    try {
      return await openDb({ databaseUrl: config.databaseUrl, pgliteDir: config.pgliteDir });
    } catch (e) {
      if (i >= attempts || !config.databaseUrl) throw e;
      console.warn(`Database not ready (attempt ${i}/${attempts}): ${(e as Error).message}`);
      await new Promise((r) => setTimeout(r, 2000 * i));
    }
  }
}

const handle = await openWithRetry();
if (await catalogueIsEmpty(handle.db)) {
  const r = await seedCatalogue(handle.db);
  console.log(`Empty catalogue: seeded ${r.restaurants} restaurants, ${r.dishes} dishes.`);
}

const app = createApp(handle.db, {
  evalTokenEnabled: config.evalTokenEnabled, simTimeScale: config.simTimeScale, enforceOpenHours: config.enforceOpenHours,
  deliveryFeeEnabled: config.deliveryFeeEnabled,
});
const server = app.listen(config.port, () => console.log(`Twiggy API listening on :${config.port}`));

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    server.close();
    handle.close().finally(() => process.exit(0));
  });
}
