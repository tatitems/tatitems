"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/db";
import { assertPermission } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { failure, type ActionState } from "@/lib/action-state";
import { PO_STATUS } from "@/lib/purchase";
import { cancelReceipt, receiveOrder } from "@/lib/receiving";
import { fmtQty } from "@/lib/stock-types";

const dateOrNull = z.union([z.literal(""), z.iso.date("Date invalide.")]).transform((v) => v || null);
const rowInput = z.object({
  orderLineId: z.number().int().positive(),
  quantity: z
    .string()
    .trim()
    .transform((v) => v.replace(/\s/g, "").replace(",", "."))
    .pipe(z.union([z.literal(""), z.string().regex(/^\d+(\.\d{1,3})?$/, "Quantité invalide.")]))
    .transform((v) => (v === "" ? 0 : Number(v))),
  conforming: z.boolean(),
  issue: z.string().trim().max(300),
  lot: z.string().trim().max(60),
  serials: z.string().max(20000),
  expiryDate: dateOrNull,
  mfgDate: dateOrNull,
  location: z.string().trim().max(80),
});

const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

/** Réception d'une commande : droit de créer des mouvements de stock (responsable stock) et de voir les achats. */
export async function createReceipt(orderId: number, _: ActionState, form: FormData): Promise<ActionState> {
  let newId = 0;
  try {
    const me = await assertPermission("stock", "create");
    await assertPermission("purchases", "view");
    let raw: unknown = [];
    try {
      raw = JSON.parse(s(form, "rows") || "[]");
    } catch {
      raw = [];
    }
    const parsed = z.array(rowInput).max(500).safeParse(raw);
    if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Saisie invalide." };
    const rows = parsed.data
      .map((r) => ({ ...r, serials: [...new Set(r.serials.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean))].map((x) => x.slice(0, 60)) }))
      // Lignes laissées vides : rien reçu pour elles.
      .filter((r) => r.quantity > 0 || r.serials.length > 0);
    const receivedDate = s(form, "receivedDate");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(receivedDate)) return { ok: false, message: "Vérifiez les champs signalés.", fieldErrors: { receivedDate: "Date invalide." } };

    await db.transaction(async (tx) => {
      const r = await receiveOrder(tx, me, {
        orderId,
        warehouse: s(form, "warehouse"),
        receivedDate,
        deliveryNote: s(form, "deliveryNote").slice(0, 80),
        comment: s(form, "comment").slice(0, 2000),
        rows,
      });
      newId = r.receipt.id;
      const total = rows.reduce((t, x) => t + x.quantity, 0);
      const bad = rows.filter((x) => !x.conforming).reduce((t, x) => t + x.quantity, 0);
      const summary = `Réception ${r.receipt.number} de la commande ${r.order.number} : ${fmtQty(total)} unité(s)${bad ? `, dont ${fmtQty(bad)} non conforme(s) en Quarantaine` : ""} ; commande « ${PO_STATUS[r.status].label} »`;
      await writeAudit(tx, me, { action: "create", entity: "purchase_receipt", entityId: String(r.receipt.id), summary });
      await writeAudit(tx, me, { action: "receive", entity: "purchase_order", entityId: String(orderId), summary });
    });
    revalidatePath("/achats", "layout");
    revalidatePath("/stock", "layout");
  } catch (e) {
    return failure(e);
  }
  redirect(`/achats/receptions/${newId}`);
}

export async function cancelReceiptAction(id: number, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("stock", "validate");
    const why = s(form, "why");
    if (why.length < 3) return { ok: false, message: "Vérifiez les champs signalés.", fieldErrors: { why: "Indiquez la raison de l'annulation." } };
    await db.transaction(async (tx) => {
      const r = await cancelReceipt(tx, me, id, why.slice(0, 300));
      const summary = `Réception ${r.receipt.number} annulée (contre-mouvements) : ${why.slice(0, 300)}`;
      await writeAudit(tx, me, { action: "cancel", entity: "purchase_receipt", entityId: String(id), summary });
      await writeAudit(tx, me, { action: "cancel_receipt", entity: "purchase_order", entityId: String(r.receipt.orderId), summary });
    });
    revalidatePath("/achats", "layout");
    revalidatePath("/stock", "layout");
    return { ok: true, message: "Réception annulée : le stock et la commande sont revenus à l'état d'avant." };
  } catch (e) {
    return failure(e);
  }
}
