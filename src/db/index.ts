import "server-only";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "./schema";
import { createDatabase } from "./connect";

export type Db = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

// Une seule connexion par processus, conservée entre les rechargements du serveur de développement.
const g = globalThis as unknown as { __tmsDb?: Db };

export const db: Db = g.__tmsDb ?? createDatabase();
g.__tmsDb = db;

export { schema };
