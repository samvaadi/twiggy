import { config } from "../config";
import { openDb } from "../db/client";
import { seedCatalogue } from "../services/seed";

const handle = await openDb({ databaseUrl: config.databaseUrl, pgliteDir: config.pgliteDir });
try {
  const r = await seedCatalogue(handle.db, process.argv[2]);
  console.log(`Seeded ${r.restaurants} restaurants and ${r.dishes} dishes.`);
  console.log(`Dishes with allergens added from their names: ${r.inferredAllergenDishes}`);
  console.log(`Descriptions with instruction-like text removed: ${r.flaggedDescriptions.length}`);
  for (const f of r.flaggedDescriptions) console.log(`  ${f.id} ${f.name}: ${f.removed.join(" | ")}`);
} finally {
  await handle.close();
}
