import "server-only";
import { schema, type Tx } from "@/db";
import { clientIp, type CurrentUser } from "@/lib/authz";

type Entry = {
  action: string;
  entity: string;
  entityId?: string | null;
  summary: string;
  before?: unknown;
  after?: unknown;
};

/**
 * Écrit une ligne du journal d'activité dans la MÊME transaction que l'opération :
 * si l'une échoue, aucune des deux n'est enregistrée (SFD règle 10).
 */
export async function writeAudit(tx: Tx, user: Pick<CurrentUser, "id" | "name"> | null, e: Entry) {
  await tx.insert(schema.auditLog).values({
    userId: user?.id ?? null,
    userName: user?.name ?? null,
    action: e.action,
    entity: e.entity,
    entityId: e.entityId ?? null,
    summary: e.summary,
    before: e.before ?? null,
    after: e.after ?? null,
    ip: await clientIp(),
  });
}
