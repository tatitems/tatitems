"use server";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { assertPermission } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { failure, type ActionState } from "@/lib/action-state";

const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
const bad = (field: string, message: string): ActionState => ({ ok: false, message: "Vérifiez les champs signalés.", fieldErrors: { [field]: message } });

/**
 * Blocage d'un lot (rappel fabricant, alerte de matériovigilance) : il ne peut plus être vendu,
 * livré ni libéré de Quarantaine (SFD 5.5). Réservé aux responsables (stock:validate).
 */
export async function setLotBlocked(lotId: number, blocked: boolean, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("stock", "validate");
    const reason = s(form, "reason").slice(0, 300);
    if (blocked && reason.length < 3) return bad("reason", "Indiquez la raison du blocage (ex. rappel fabricant n°…).");
    await db.transaction(async (tx) => {
      const [before] = await tx.select().from(schema.stockLot).where(eq(schema.stockLot.id, lotId)).for("update");
      if (!before) throw new Error("Lot introuvable.");
      if (before.blocked === blocked) throw new Error(blocked ? "Ce lot est déjà bloqué." : "Ce lot n'est pas bloqué.");
      await tx.update(schema.stockLot).set({ blocked, blockReason: blocked ? reason : "" }).where(eq(schema.stockLot.id, lotId));
      await writeAudit(tx, me, {
        action: blocked ? "block" : "unblock",
        entity: "stock_lot",
        entityId: String(lotId),
        summary: blocked ? `Lot ${before.number} bloqué : ${reason}` : `Lot ${before.number} débloqué${reason ? ` : ${reason}` : ""} (motif du blocage : ${before.blockReason || "—"})`,
      });
    });
    revalidatePath("/stock", "layout");
    return { ok: true, message: blocked ? "Lot bloqué : il ne peut plus être vendu, livré ni libéré." : "Lot débloqué." };
  } catch (e) {
    return failure(e);
  }
}

/** Correction des informations d'un lot (dates, fournisseur d'origine), tracée dans le journal. */
export async function updateLot(lotId: number, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("stock", "validate");
    const expiryDate = s(form, "expiryDate") || null;
    const mfgDate = s(form, "mfgDate") || null;
    const supplierId = s(form, "supplierId") || null;
    if (expiryDate && !isDate(expiryDate)) return bad("expiryDate", "Date invalide.");
    if (mfgDate && !isDate(mfgDate)) return bad("mfgDate", "Date invalide.");
    if (mfgDate && expiryDate && mfgDate > expiryDate) return bad("expiryDate", "L'expiration doit suivre la fabrication.");
    if (supplierId) {
      const [sup] = await db.select({ id: schema.supplier.id }).from(schema.supplier).where(eq(schema.supplier.id, supplierId));
      if (!sup) return bad("supplierId", "Fournisseur inconnu.");
    }
    await db.transaction(async (tx) => {
      const [before] = await tx.select().from(schema.stockLot).where(eq(schema.stockLot.id, lotId)).for("update");
      if (!before) throw new Error("Lot introuvable.");
      const [p] = await tx.select().from(schema.product).where(eq(schema.product.id, before.productId));
      if (p.expiryManaged && !expiryDate) throw new Error("Ce produit exige une date d'expiration.");
      const after = { expiryDate, mfgDate, supplierId };
      const changed = (Object.keys(after) as (keyof typeof after)[]).filter((k) => before[k] !== after[k]);
      if (!changed.length) throw new Error("Aucune modification.");
      await tx.update(schema.stockLot).set(after).where(eq(schema.stockLot.id, lotId));
      await writeAudit(tx, me, {
        action: "update",
        entity: "stock_lot",
        entityId: String(lotId),
        summary: `Lot ${before.number} modifié (${changed.map((k) => ({ expiryDate: "expiration", mfgDate: "fabrication", supplierId: "fournisseur" })[k]).join(", ")})`,
        before: Object.fromEntries(changed.map((k) => [k, before[k]])),
        after: Object.fromEntries(changed.map((k) => [k, after[k]])),
      });
    });
    revalidatePath("/stock", "layout");
    return { ok: true, message: "Lot enregistré." };
  } catch (e) {
    return failure(e);
  }
}
