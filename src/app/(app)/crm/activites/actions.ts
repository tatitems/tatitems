"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { assertPermission } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { failure, fromZod, type ActionState } from "@/lib/action-state";
import { ACTIVITY_TYPE, isActivityType } from "@/lib/crm";

const s = (f: FormData, k: string) => String(f.get(k) ?? "");
const input = z.object({
  type: z.string().refine(isActivityType, "Choisissez le type."),
  subject: z.string().trim().min(2, "Donnez un sujet.").max(200),
  notes: z.string().trim().max(2000),
  dueDate: z.iso.date("Date invalide."),
  assignedToId: z.string().trim().max(80).transform((v) => v || null),
});

/** Rattachée à un prospect, un client ou une opportunité (au plus un des trois), ou libre. */
export async function saveActivity(target: { prospectId: number | null; customerId: string | null; opportunityId: number | null; back: string }, _: ActionState, form: FormData): Promise<ActionState> {
  // Le chemin de retour vient de la page : on n'accepte qu'un chemin interne du CRM.
  const back = /^\/crm\/[a-z0-9/-]*$/.test(target.back) ? target.back : "/crm/activites";
  try {
    const me = await assertPermission("crm", "create");
    const p = input.safeParse(Object.fromEntries(Object.keys(input.shape).map((k) => [k, s(form, k)])));
    if (!p.success) return fromZod(p.error);
    const link = { prospectId: target.prospectId, customerId: target.customerId, opportunityId: target.opportunityId };
    await db.transaction(async (tx) => {
      const [a] = await tx.insert(schema.activity).values({ ...p.data, ...link, createdBy: me.id, createdByName: me.name }).returning();
      await writeAudit(tx, me, { action: "create", entity: "activity", entityId: String(a.id), summary: `${ACTIVITY_TYPE[a.type as keyof typeof ACTIVITY_TYPE]} : ${a.subject} (pour le ${a.dueDate})` });
    });
    revalidatePath("/crm", "layout");
  } catch (e) {
    return failure(e);
  }
  redirect(back);
}

async function close(id: number, status: "done" | "cancelled") {
  const me = await assertPermission("crm", "edit");
  await db.transaction(async (tx) => {
    const [a] = await tx.select().from(schema.activity).where(eq(schema.activity.id, id)).for("update");
    if (!a) throw new Error("Activité introuvable.");
    if (a.status !== "open") throw new Error("Cette activité est déjà clôturée.");
    await tx.update(schema.activity).set({ status, doneAt: new Date() }).where(eq(schema.activity.id, id));
    await writeAudit(tx, me, { action: status === "done" ? "done" : "cancel", entity: "activity", entityId: String(id), summary: `${status === "done" ? "Faite" : "Annulée"} : ${a.subject}` });
  });
  revalidatePath("/crm", "layout");
}

export async function doneActivity(id: number, _: ActionState, _form: FormData): Promise<ActionState> {
  try {
    await close(id, "done");
    return { ok: true, message: "Activité faite." };
  } catch (e) {
    return failure(e);
  }
}

export async function cancelActivity(id: number, _: ActionState, _form: FormData): Promise<ActionState> {
  try {
    await close(id, "cancelled");
    return { ok: true, message: "Activité annulée." };
  } catch (e) {
    return failure(e);
  }
}

