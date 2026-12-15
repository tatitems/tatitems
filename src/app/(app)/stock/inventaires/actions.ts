"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, isNull } from "drizzle-orm";
import { db, schema } from "@/db";
import { assertPermission } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { failure, type ActionState } from "@/lib/action-state";
import { closeInventory, lotForEntry, startInventory } from "@/lib/stock-moves";
import { fmtQty } from "@/lib/stock-types";

const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const bad = (field: string, message: string): ActionState => ({ ok: false, message: "Vérifiez les champs signalés.", fieldErrors: { [field]: message } });
/** Quantité comptée : 0 accepté (article absent), 3 décimales au plus. */
const parseCount = (v: string) => {
  const t = v.replace(/\s/g, "").replace(",", ".");
  return /^\d+(\.\d{1,3})?$/.test(t) ? Number(t) : null;
};

async function counting(inventoryId: number) {
  const [inv] = await db.select().from(schema.inventory).where(eq(schema.inventory.id, inventoryId));
  if (!inv) throw new Error("Inventaire introuvable.");
  if (inv.status !== "counting") throw new Error("Cet inventaire est clos.");
  return inv;
}

/** Lance un inventaire : bloque les mouvements du dépôt jusqu'à sa clôture. Réservé aux responsables. */
export async function startInventoryAction(_: ActionState, form: FormData): Promise<ActionState> {
  let id = 0;
  try {
    const me = await assertPermission("stock", "validate");
    const warehouse = s(form, "warehouse");
    const [w] = await db.select().from(schema.warehouse).where(and(eq(schema.warehouse.code, warehouse), eq(schema.warehouse.active, true)));
    if (!w) return bad("warehouse", "Choisissez un dépôt.");
    await db.transaction(async (tx) => {
      const inv = await startInventory(tx, me, w.code, s(form, "note").slice(0, 500));
      id = inv.id;
      await writeAudit(tx, me, { action: "create", entity: "inventory", entityId: String(inv.id), summary: `Inventaire ${inv.number} lancé : ${w.name} (mouvements du dépôt bloqués)` });
    });
    revalidatePath("/stock", "layout");
  } catch (e) {
    return failure(e);
  }
  redirect(`/stock/inventaires/${id}`);
}

/** Enregistre les quantités comptées (champ vide : pas encore compté). */
export async function saveCounts(inventoryId: number, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("stock", "edit");
    const inv = await counting(inventoryId);
    const lines = await db.select().from(schema.inventoryLine).where(eq(schema.inventoryLine.inventoryId, inventoryId));
    const errors: Record<string, string> = {};
    const changes: { id: number; counted: string | null }[] = [];
    for (const l of lines) {
      if (!form.has(`c_${l.id}`)) continue;
      const raw = s(form, `c_${l.id}`);
      const n = raw === "" ? null : parseCount(raw);
      if (raw !== "" && n == null) {
        errors[`c_${l.id}`] = "Nombre invalide.";
        continue;
      }
      const next = n == null ? null : String(n);
      if ((l.counted == null ? null : String(Number(l.counted))) !== next) changes.push({ id: l.id, counted: next });
    }
    if (Object.keys(errors).length) return { ok: false, message: "Vérifiez les quantités signalées.", fieldErrors: errors };
    if (!changes.length) return { ok: true, message: "Aucune modification." };
    await db.transaction(async (tx) => {
      for (const c of changes) {
        await tx
          .update(schema.inventoryLine)
          .set({ counted: c.counted, countedByName: c.counted == null ? null : me.name, countedAt: c.counted == null ? null : new Date() })
          .where(eq(schema.inventoryLine.id, c.id));
      }
      await writeAudit(tx, me, { action: "count", entity: "inventory", entityId: String(inventoryId), summary: `Inventaire ${inv.number} : ${changes.length} ligne(s) comptée(s)` });
    });
    revalidatePath(`/stock/inventaires/${inventoryId}`);
    return { ok: true, message: `${changes.length} quantité(s) enregistrée(s).` };
  } catch (e) {
    return failure(e);
  }
}

/** Article trouvé au comptage mais absent de la liste (autre emplacement, lot non enregistré…). */
export async function addInventoryLine(inventoryId: number, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("stock", "edit");
    const inv = await counting(inventoryId);
    const [p] = await db.select().from(schema.product).where(eq(schema.product.id, s(form, "productId")));
    if (!p) return bad("productId", "Choisissez un produit.");
    if (p.isKit) return bad("productId", "Un kit se compte par ses composants.");
    const counted = parseCount(s(form, "counted"));
    if (counted == null) return bad("counted", "Quantité comptée attendue (0 accepté).");
    if (p.tracking === "serial" && counted > 1) return bad("counted", "Un numéro de série correspond à une seule unité.");
    const location = s(form, "location").slice(0, 80);
    const lotNumber = s(form, "lotNumber");
    const expiryDate = s(form, "expiryDate") || null;
    if (p.tracking !== "none" && !lotNumber) return bad("lotNumber", "N° de lot ou de série obligatoire pour ce produit.");
    if (expiryDate && !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) return bad("expiryDate", "Date invalide.");

    await db.transaction(async (tx) => {
      const lotId = p.tracking === "none" ? null : await lotForEntry(tx, p, lotNumber.slice(0, 60), { expiryDate, mfgDate: null });
      const [b] = await tx
        .select({ qty: schema.stockBalance.qty })
        .from(schema.stockBalance)
        .where(
          and(
            eq(schema.stockBalance.productId, p.id),
            eq(schema.stockBalance.warehouse, inv.warehouse),
            eq(schema.stockBalance.location, location),
            lotId == null ? isNull(schema.stockBalance.lotId) : eq(schema.stockBalance.lotId, lotId),
          ),
        );
      const inserted = await tx
        .insert(schema.inventoryLine)
        .values({ inventoryId, productId: p.id, location, lotId, expected: b?.qty ?? "0", counted: String(counted), countedByName: me.name, countedAt: new Date() })
        .onConflictDoNothing()
        .returning();
      if (!inserted.length) throw new Error("Cet article (produit, emplacement, lot) est déjà dans la liste : corrigez sa quantité.");
      await writeAudit(tx, me, {
        action: "count",
        entity: "inventory",
        entityId: String(inventoryId),
        summary: `Inventaire ${inv.number} : ajout de ${p.reference}${lotNumber ? ` (${lotNumber})` : ""}${location ? ` à ${location}` : ""}, ${fmtQty(counted)} compté(s)`,
      });
    });
    revalidatePath(`/stock/inventaires/${inventoryId}`);
    return { ok: true, message: "Article ajouté." };
  } catch (e) {
    return failure(e);
  }
}

/** Validation : les écarts deviennent des mouvements et le dépôt est débloqué. */
export async function validateInventory(inventoryId: number, _: ActionState, __: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("stock", "validate");
    await db.transaction(async (tx) => {
      const moves = await closeInventory(tx, inventoryId, me);
      const [inv] = await tx.select().from(schema.inventory).where(eq(schema.inventory.id, inventoryId));
      await writeAudit(tx, me, {
        action: "validate",
        entity: "inventory",
        entityId: String(inventoryId),
        summary: `Inventaire ${inv.number} validé : ${moves.length} écart(s) passé(s) en stock${moves.length ? ` (${moves.map((m) => m.number).join(", ")})` : ""}`,
      });
    });
    revalidatePath("/stock", "layout");
    return { ok: true, message: "Inventaire validé : écarts passés en stock, dépôt débloqué." };
  } catch (e) {
    return failure(e);
  }
}

export async function cancelInventory(inventoryId: number, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("stock", "validate");
    const why = s(form, "why");
    if (why.length < 3) return bad("why", "Indiquez la raison de l'annulation.");
    await db.transaction(async (tx) => {
      const [inv] = await tx.select().from(schema.inventory).where(eq(schema.inventory.id, inventoryId)).for("update");
      if (!inv || inv.status !== "counting") throw new Error("Cet inventaire est déjà clos.");
      await tx
        .update(schema.inventory)
        .set({ status: "cancelled", closedAt: new Date(), closedByName: me.name, note: [inv.note, `Annulé : ${why}`].filter(Boolean).join("\n") })
        .where(eq(schema.inventory.id, inventoryId));
      await writeAudit(tx, me, { action: "cancel", entity: "inventory", entityId: String(inventoryId), summary: `Inventaire ${inv.number} annulé : ${why} (aucun écart passé)` });
    });
    revalidatePath("/stock", "layout");
    return { ok: true, message: "Inventaire annulé : le dépôt est débloqué, le stock n'a pas changé." };
  } catch (e) {
    return failure(e);
  }
}
