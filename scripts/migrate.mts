// Applique les migrations SQL du dossier drizzle/ à la base indiquée par DATABASE_URL.
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createDatabase } from "../src/db/connect";

const db = createDatabase();
await migrate(db, { migrationsFolder: "./drizzle" });
console.log("Migrations appliquées.");
process.exit(0);
