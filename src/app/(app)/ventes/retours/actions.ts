"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/db";
import { assertPermission } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { failure, type ActionState } from "@/lib/action-state";
import { cancelReturn, createReturn, decideReturn } from "@/lib/customer-return";
import { todayMorocco } from "@/lib/lots";

const input = z.object({
  date: z.iso.date("Date invalide."),
  reason: z.string().trim().min(3, "Indiquez le motif du retour.").max(500),
  notes: z.string().trim().max(1000),
  lines: z.array(z.object({ pickId: z.number().int().positive(), quantity: z.number().finite().positive().max(1e9) })).min(1, "Indiquez au moins une quantité retournée.").max(200),
});
const s = (f: FormData, k: string) => String(f.get(k) ?? "");

/** Enregistre un retour : le stock entre en Quarantaine, référencé au bon et au lot d'origine. */
export async function saveReturn(deliveryId: number, _: ActionState, form: FormData): Promise<ActionState> {
  let newId = 0;
  try {
    const me = await assertPermission("sales", "create");
    let lines: unknown = [];
    try {
      lines = JSON.parse(s(form, "lines") || "[]");
    } catch {
      lines = [];
    }
    const parsed = input.safeParse({ date: s(form, "date"), reason: s(form, "reason"), notes: s(form, "notes"), lines });
    if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Vérifiez les champs." };
    if (parsed.data.date > todayMorocco()) return { ok: false, message: "La date du retour est dans le futur." };
    await db.transaction(async (tx) => {
      const r = await createReturn(tx, me, { deliveryId, ...parsed.data });
      newId = r.ret.id;
      await writeAudit(tx, me, { action: "create", entity: "customer_return", entityId: String(r.ret.id), summary: `Retour ${r.ret.number} du bon ${r.delivery.number} : ${parsed.data.lines.length} ligne(s) en ${r.warehouse.name} (${parsed.data.reason.slice(0, 200)})` });
    });
    revalidatePath("/ventes", "layout");
    revalidatePath("/stock", "layout");
  } catch (e) {
    return failure(e);
  }
  redirect(`/ventes/retours/${newId}`);
}

export async function decideReturnAction(id: number, accept: boolean, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("sales", "validate");
    const note = s(form, "note").trim();
    if (!accept && note.length < 3) return { ok: false, message: "Vérifiez les champs signalés.", fieldErrors: { note: "Indiquez la raison du refus." } };
    await db.transaction(async (tx) => {
      const r = await decideReturn(tx, me, id, accept, note);
      await writeAudit(tx, me, { action: accept ? "accept" : "refuse", entity: "customer_return", entityId: String(id), summary: `Retour ${r.number} ${accept ? "accepté, avoir à émettre" : "refusé"}${note ? ` : ${note.slice(0, 300)}` : ""}` });
    });
    revalidatePath("/ventes", "layout");
    return { ok: true, message: accept ? "Retour accepté : l'avoir sera à émettre." : "Retour refusé." };
  } catch (e) {
    return failure(e);
  }
}

export async function cancelReturnAction(id: number, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("sales", "edit");
    const why = s(form, "why").trim();
    if (why.length < 3) return { ok: false, message: "Vérifiez les champs signalés.", fieldErrors: { why: "Indiquez la raison." } };
    await db.transaction(async (tx) => {
      const r = await cancelReturn(tx, me, id, why);
      await writeAudit(tx, me, { action: "cancel", entity: "customer_return", entityId: String(id), summary: `Retour ${r.number} annulé, stock retiré de la Quarantaine : ${why.slice(0, 300)}` });
    });
    revalidatePath("/ventes", "layout");
    revalidatePath("/stock", "layout");
    return { ok: true, message: "Retour annulé." };
  } catch (e) {
    return failure(e);
  }
}
