import { createApp } from "./app";
import { config } from "./config";
import { openDb } from "./db/client";
import { catalogueIsEmpty, seedCatalogue } from "./services/seed";

const handle = await openDb({ databaseUrl: config.databaseUrl, pgliteDir: config.pgliteDir });
if (await catalogueIsEmpty(handle.db)) {
  const r = await seedCatalogue(handle.db);
  console.log(`Empty catalogue: seeded ${r.restaurants} restaurants, ${r.dishes} dishes.`);
}

const app = createApp(handle.db, { evalTokenEnabled: config.evalTokenEnabled });
const server = app.listen(config.port, () => console.log(`Twiggy API listening on :${config.port}`));

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    server.close();
    handle.close().finally(() => process.exit(0));
  });
}
