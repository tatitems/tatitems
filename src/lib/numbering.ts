import { and, eq, sql } from "drizzle-orm";
import * as schema from "@/db/schema";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

type Executor = Pick<NodePgDatabase<typeof schema>, "select" | "insert">;

export function formatDocumentNumber(prefix: string, year: number, n: number, padding: number) {
  return `${prefix}-${year}-${String(n).padStart(padding, "0")}`;
}

/**
 * Attribue le numéro suivant d'un type de document pour un exercice (décision Q6 : FAC-2027-00001).
 * À appeler DANS la transaction qui valide le document : l'incrément est atomique (une seule requête
 * INSERT … ON CONFLICT DO UPDATE … RETURNING), donc deux validations simultanées ne reçoivent jamais
 * le même numéro, et un échec de la transaction n'en consomme aucun (pas de trou).
 */
export async function nextDocumentNumber(tx: Executor, documentType: string, year: number) {
  const [fy] = await tx.select().from(schema.fiscalYear).where(eq(schema.fiscalYear.year, year));
  if (!fy) throw new Error(`L'exercice ${year} n'est pas ouvert.`);
  if (fy.closed) throw new Error(`L'exercice ${year} est clôturé.`);

  const [dt] = await tx.select().from(schema.documentType).where(eq(schema.documentType.code, documentType));
  if (!dt) throw new Error(`Type de document inconnu : ${documentType}.`);

  const [row] = await tx
    .insert(schema.documentSequence)
    .values({ documentType, year, lastNumber: 1 })
    .onConflictDoUpdate({
      target: [schema.documentSequence.documentType, schema.documentSequence.year],
      set: { lastNumber: sql`${schema.documentSequence.lastNumber} + 1` },
      where: and(eq(schema.documentSequence.documentType, documentType), eq(schema.documentSequence.year, year)),
    })
    .returning({ n: schema.documentSequence.lastNumber });

  return formatDocumentNumber(dt.prefix, year, row.n, dt.padding);
}
