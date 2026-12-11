// Copie une seule fois les données de l'ancienne base PGlite (./.data/tms) vers le PostgreSQL
// indiqué par DATABASE_URL. La base cible doit être migrée et vide (aucun compte).
// Usage : npm run db:copy-pglite   (arrêter le serveur de développement avant : PGlite verrouille son dossier)
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";

const source = process.env.PGLITE_SOURCE ?? "./.data/tms";
const target = process.env.DATABASE_URL;
if (!target?.startsWith("postgres")) throw new Error("DATABASE_URL doit pointer vers PostgreSQL (postgres://…).");

// Ordre imposé par les clés étrangères.
const TABLES = [
  "user", "session", "account", "verification", "two_factor",
  "role", "role_permission", "user_role",
  "company_settings", "tax_rate", "currency", "exchange_rate", "fiscal_year",
  "document_type", "document_sequence", "warehouse", "unit", "payment_method",
  "approval_threshold", "audit_log",
];

const src = new PGlite(source);
const dst = new pg.Client({ connectionString: target });
await dst.connect();

const { rows: [{ n }] } = await dst.query<{ n: string }>(`select count(*) as n from "user"`);
if (Number(n) > 0) throw new Error("La base PostgreSQL contient déjà des comptes : copie annulée pour ne rien écraser.");

try {
  await dst.query("begin");
  for (const table of TABLES) {
    const cols = await src.query<{ column_name: string; data_type: string }>(
      `select column_name, data_type from information_schema.columns where table_schema = 'public' and table_name = $1 order by ordinal_position`,
      [table],
    );
    const names = cols.rows.map((c) => c.column_name);
    const json = new Set(cols.rows.filter((c) => c.data_type === "json" || c.data_type === "jsonb").map((c) => c.column_name));
    const { rows } = await src.query<Record<string, unknown>>(`select * from "${table}"`);
    await dst.query(`delete from "${table}"`); // lignes éventuellement posées par une migration
    for (const row of rows) {
      const values = names.map((c) => (json.has(c) && row[c] != null ? JSON.stringify(row[c]) : row[c]));
      await dst.query(
        `insert into "${table}" (${names.map((c) => `"${c}"`).join(", ")}) values (${names.map((_, i) => `$${i + 1}`).join(", ")})`,
        values,
      );
    }
    console.log(`${table} : ${rows.length} ligne(s)`);
  }
  // Remet les compteurs des identifiants automatiques après le plus grand id copié.
  for (const table of ["exchange_rate", "audit_log"]) {
    await dst.query(`select setval(pg_get_serial_sequence('"${table}"', 'id'), coalesce((select max(id) from "${table}"), 0) + 1, false)`);
  }
  await dst.query("commit");
  console.log("Copie terminée.");
} catch (e) {
  await dst.query("rollback");
  throw e;
} finally {
  await dst.end();
  await src.close();
}
