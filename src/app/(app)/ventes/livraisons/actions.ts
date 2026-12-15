"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { assertPermission } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { failure, type ActionState } from "@/lib/action-state";
import { cancelDelivery, createDelivery } from "@/lib/delivery";
import { todayMorocco } from "@/lib/lots";
import { deleteUpload, saveUpload } from "@/lib/storage";

const qty = z.number().finite().positive().max(1e9);
const input = z.object({
  date: z.iso.date("Date invalide."),
  notes: z.string().trim().max(1000),
  items: z.array(z.object({ orderLineId: z.number().int().positive(), quantity: qty })).min(1, "Indiquez au moins une quantité à livrer.").max(200),
  picks: z.array(z.object({ orderLineId: z.number().int().positive(), productId: z.string().min(1), balanceId: z.number().int().positive(), quantity: qty })).max(2000),
});

const s = (f: FormData, k: string) => String(f.get(k) ?? "");
const json = (f: FormData, k: string) => {
  try {
    return JSON.parse(s(f, k) || "[]");
  } catch {
    return [];
  }
};

/** Crée le bon de livraison : c'est lui qui sort le stock, lot par lot (SFD 9.1, 9.4). */
export async function saveDelivery(orderId: number, _: ActionState, form: FormData): Promise<ActionState> {
  let newId = 0;
  try {
    const me = await assertPermission("sales", "edit");
    const parsed = input.safeParse({ date: s(form, "date"), notes: s(form, "notes"), items: json(form, "items"), picks: json(form, "picks") });
    if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Vérifiez les champs." };
    if (parsed.data.date > todayMorocco()) return { ok: false, message: "La date de livraison est dans le futur." };
    await db.transaction(async (tx) => {
      const r = await createDelivery(tx, me, { orderId, ...parsed.data });
      newId = r.delivery.id;
      await writeAudit(tx, me, { action: "create", entity: "delivery", entityId: String(r.delivery.id), summary: `Bon ${r.delivery.number} sur la commande ${r.order.number} : ${parsed.data.items.length} ligne(s) livrée(s), ${r.picks} prélèvement(s) de stock` });
      await writeAudit(tx, me, { action: "deliver", entity: "sales_order", entityId: String(orderId), summary: `Livraison ${r.delivery.number} : commande ${r.status === "delivered" ? "livrée en totalité" : "partiellement livrée"}` });
    });
    revalidatePath("/ventes", "layout");
    revalidatePath("/stock", "layout");
  } catch (e) {
    return failure(e);
  }
  redirect(`/ventes/livraisons/${newId}`);
}

export async function cancelDeliveryAction(id: number, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("sales", "validate");
    const why = s(form, "why").trim();
    if (why.length < 3) return { ok: false, message: "Vérifiez les champs signalés.", fieldErrors: { why: "Indiquez la raison." } };
    await db.transaction(async (tx) => {
      const r = await cancelDelivery(tx, me, id, why);
      await writeAudit(tx, me, { action: "cancel", entity: "delivery", entityId: String(id), summary: `Bon ${r.delivery.number} annulé, stock remis : ${why.slice(0, 300)}` });
      await writeAudit(tx, me, { action: "cancel_delivery", entity: "sales_order", entityId: String(r.delivery.orderId), summary: `Livraison ${r.delivery.number} annulée : ${why.slice(0, 300)}` });
    });
    revalidatePath("/ventes", "layout");
    revalidatePath("/stock", "layout");
    return { ok: true, message: "Bon annulé : le stock est remis." };
  } catch (e) {
    return failure(e);
  }
}

/** Bon signé par le client (photo ou scan). Un nouveau fichier remplace le précédent. */
export async function attachSigned(id: number, _: ActionState, form: FormData): Promise<ActionState> {
  let saved: string | null = null;
  try {
    const me = await assertPermission("sales", "edit");
    const f = form.get("file");
    if (!(f instanceof File) || f.size === 0) return { ok: false, message: "Vérifiez les champs signalés.", fieldErrors: { file: "Choisissez la photo ou le scan du bon signé." } };
    const u = await saveUpload(f);
    saved = u.key;
    let old: string | null = null;
    await db.transaction(async (tx) => {
      const [d] = await tx.select().from(schema.delivery).where(eq(schema.delivery.id, id)).for("update");
      if (!d) throw new Error("Bon de livraison introuvable.");
      if (d.status === "cancelled") throw new Error("Ce bon est annulé.");
      old = d.signedKey;
      await tx.update(schema.delivery).set({ signedKey: u.key, signedName: f.name.slice(0, 200), signedMime: u.mime, signedSize: u.size, signedAt: new Date() }).where(eq(schema.delivery.id, id));
      await writeAudit(tx, me, { action: "attach", entity: "delivery", entityId: String(id), summary: `Bon ${d.number} : bon signé joint (${f.name.slice(0, 80)})` });
    });
    if (old) await deleteUpload(old).catch(() => {});
    revalidatePath(`/ventes/livraisons/${id}`);
    return { ok: true, message: "Bon signé enregistré." };
  } catch (e) {
    if (saved) await deleteUpload(saved).catch(() => {});
    return failure(e);
  }
}
