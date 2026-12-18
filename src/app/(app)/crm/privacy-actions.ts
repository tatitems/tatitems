"use server";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { assertPermission } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { failure, type ActionState } from "@/lib/action-state";
import { anonymizeCustomer, anonymizeProspect, type PersonKind } from "@/lib/privacy";

/** Anonymisation à la demande de la personne (loi 09-08) : droit de suppression du CRM, motif obligatoire, tracée au journal. */
export async function anonymizeAction(kind: PersonKind, id: string, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("crm", "delete");
    const why = String(form.get("why") ?? "").trim();
    if (why.length < 3) return { ok: false, message: "Vérifiez les champs signalés.", fieldErrors: { why: "Indiquez la demande reçue (date, canal)." } };
    await db.transaction(async (tx) => {
      if (kind === "prospect") await anonymizeProspect(tx, Number(id));
      else await anonymizeCustomer(tx, id);
      await writeAudit(tx, me, { action: "anonymize", entity: kind, entityId: id, summary: `Données personnelles anonymisées (loi 09-08) : ${why.slice(0, 300)}` });
    });
    revalidatePath("/crm", "layout");
    return { ok: true, message: "Données anonymisées." };
  } catch (e) {
    return failure(e);
  }
}
