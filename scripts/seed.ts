import { closeDb, db } from '../apps/server/src/db/mongo';
import { seedCatalogue } from '../apps/server/src/db/seed';

const c = await db();
const result = await seedCatalogue(c, true);
console.log(`Catalogue ready: ${await c.restaurants.countDocuments()} restaurants and ${await c.dishes.countDocuments()} dishes (dataset has ${result.restaurants} and ${result.dishes}).`);
await closeDb();
