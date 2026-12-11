import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

/**
 * Connexion PostgreSQL, sur le PC de développement comme sur le VPS :
 * DATABASE_URL=postgres://utilisateur:motdepasse@hôte:5432/base
 */
export function createDatabase(url = process.env.DATABASE_URL): NodePgDatabase<typeof schema> {
  if (!url?.startsWith("postgres")) {
    throw new Error("DATABASE_URL manquante ou invalide : postgres://utilisateur:motdepasse@localhost:5432/tati_tms attendu (voir .env.example).");
  }
  const pool = new Pool({ connectionString: url, max: 10 });
  return drizzle({ client: pool, schema });
}
