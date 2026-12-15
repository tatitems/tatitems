"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db, schema, type Tx } from "@/db";
import { assertPermission, type CurrentUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { failure, fromZod, type ActionState } from "@/lib/action-state";
import { nextDocumentNumber } from "@/lib/numbering";
import { CANCELLABLE, EDITABLE, formatMoney, lineHt, orderTotals, PO_STATUS, type PoStatus } from "@/lib/purchase";
import { thresholdValue } from "@/lib/settings";
import { moroccoYear } from "@/lib/stock-moves";

const num = (max: number, msg: string, scale: number) =>
  z
    .string()
    .trim()
    .transform((v) => v.replace(/\s/g, "").replace(",", "."))
    .pipe(z.string().regex(new RegExp(`^\\d+(\\.\\d{1,${scale}})?$`), msg))
    .transform(Number)
    .pipe(z.number().max(max, msg));

const lineInput = z.object({
  productId: z.string().min(1, "Choisissez un produit."),
  supplierRef: z.string().trim().max(80),
  quantity: num(1e9, "Quantité invalide.", 3).refine((n) => n > 0, "Quantité positive attendue."),
  unitPrice: num(1e10, "Prix invalide.", 4),
  discountPct: num(100, "Remise entre 0 et 100 %.", 2),
  taxRate: num(100, "Taux de TVA invalide.", 2),
});

const orderInput = z.object({
  supplierId: z.string().min(1, "Choisissez un fournisseur."),
  orderDate: z.iso.date("Date invalide."),
  expectedDate: z.union([z.literal(""), z.iso.date("Date invalide.")]).transform((v) => v || null),
  currency: z.string().length(3, "Devise obligatoire."),
  exchangeRate: num(1e6, "Taux de change invalide.", 6).refine((n) => n > 0, "Taux de change obligatoire (Paramètres › Devises)."),
  shippingCost: num(1e10, "Frais de transport invalides.", 2),
  shippingTaxRate: num(100, "Taux invalide.", 2),
  deliveryWarehouse: z.string().transform((v) => v || null),
  docLanguage: z.enum(["fr", "en"]),
  paymentTerms: z.string().trim().max(300),
  notes: z.string().trim().max(3000),
  lines: z.array(lineInput).min(1, "Ajoutez au moins une ligne.").max(200, "200 lignes au plus."),
});

const s = (f: FormData, k: string) => String(f.get(k) ?? "");

/** Les montants d'achat sont des coûts : sans le droit « coûts », pas de commande (SFD 13). */
async function buyer(action: "create" | "edit") {
  const me = await assertPermission("purchases", action);
  if (!me.permissions.has("special:costs")) throw new Error("Préparer une commande demande aussi le droit de voir les coûts.");
  return me;
}

function parse(form: FormData) {
  let lines: unknown = [];
  try {
    lines = JSON.parse(s(form, "lines") || "[]");
  } catch {
    lines = [];
  }
  const raw = {
    supplierId: s(form, "supplierId"),
    orderDate: s(form, "orderDate"),
    expectedDate: s(form, "expectedDate"),
    currency: s(form, "currency"),
    exchangeRate: s(form, "currency") === "MAD" ? "1" : s(form, "exchangeRate"),
    shippingCost: s(form, "shippingCost") || "0",
    shippingTaxRate: s(form, "shippingTaxRate") || "0",
    deliveryWarehouse: s(form, "deliveryWarehouse"),
    docLanguage: s(form, "docLanguage") || "fr",
    paymentTerms: s(form, "paymentTerms"),
    notes: s(form, "notes"),
    lines,
  };
  const parsed = orderInput.safeParse(raw);
  if (parsed.success) return parsed;
  // Erreur de ligne : « lines.2.quantity » devient « Ligne 3 : … » dans le message général.
  const lineIssue = parsed.error.issues.find((i) => i.path[0] === "lines" && typeof i.path[1] === "number");
  return { success: false as const, error: parsed.error, lineMessage: lineIssue ? `Ligne ${Number(lineIssue.path[1]) + 1} : ${lineIssue.message}` : undefined };
}

async function checkRefs(tx: Tx, data: z.infer<typeof orderInput>) {
  const [sup] = await tx.select().from(schema.supplier).where(eq(schema.supplier.id, data.supplierId));
  if (!sup) throw new Error("Fournisseur inconnu.");
  if (!sup.active) throw new Error("Ce fournisseur est désactivé.");
  const [cur] = await tx.select().from(schema.currency).where(and(eq(schema.currency.code, data.currency), eq(schema.currency.active, true)));
  if (!cur) throw new Error("Devise inconnue ou désactivée.");
  if (data.deliveryWarehouse) {
    const [w] = await tx.select().from(schema.warehouse).where(eq(schema.warehouse.code, data.deliveryWarehouse));
    if (!w || w.quarantine) throw new Error("Dépôt de livraison invalide.");
  }
  const ids = [...new Set(data.lines.map((l) => l.productId))];
  const prods = await tx.select().from(schema.product).where(inArray(schema.product.id, ids));
  const byId = new Map(prods.map((p) => [p.id, p]));
  data.lines.forEach((l, i) => {
    const p = byId.get(l.productId);
    if (!p) throw new Error(`Ligne ${i + 1} : produit inconnu.`);
    if (p.isKit) throw new Error(`Ligne ${i + 1} : un kit ne s'achète pas, commandez ses composants.`);
    if (!p.active) throw new Error(`Ligne ${i + 1} : produit ${p.reference} désactivé.`);
    if (p.tracking === "serial" && !Number.isInteger(l.quantity)) throw new Error(`Ligne ${i + 1} : ${p.reference} se commande en unités entières.`);
  });
  return byId;
}

async function writeLines(tx: Tx, orderId: number, data: z.infer<typeof orderInput>, byId: Map<string, typeof schema.product.$inferSelect>) {
  await tx.delete(schema.purchaseOrderLine).where(eq(schema.purchaseOrderLine.orderId, orderId));
  await tx.insert(schema.purchaseOrderLine).values(
    data.lines.map((l, i) => ({
      orderId,
      position: i + 1,
      productId: l.productId,
      designation: byId.get(l.productId)!.designation,
      supplierRef: l.supplierRef,
      quantity: String(l.quantity),
      unitPrice: String(l.unitPrice),
      discountPct: String(l.discountPct),
      taxRate: String(l.taxRate),
      lineHt: String(lineHt(l)),
    })),
  );
  const t = orderTotals(data.lines, data.shippingCost, data.shippingTaxRate, data.exchangeRate);
  return { totalHt: String(t.ht), totalTax: String(t.tax), totalTtc: String(t.ttc), totalHtMad: String(t.htMad), t };
}

export async function saveOrder(id: number | null, _: ActionState, form: FormData): Promise<ActionState> {
  let newId = 0;
  try {
    const me = await buyer(id ? "edit" : "create");
    const parsed = parse(form);
    if (!parsed.success) {
      const st = fromZod(parsed.error);
      return { ...st, message: ("lineMessage" in parsed && parsed.lineMessage) || st.message };
    }
    const data = parsed.data;
    const { lines, ...head } = data;

    await db.transaction(async (tx) => {
      const byId = await checkRefs(tx, data);
      if (id) {
        const [before] = await tx.select().from(schema.purchaseOrder).where(eq(schema.purchaseOrder.id, id)).for("update");
        if (!before) throw new Error("Commande introuvable.");
        if (!EDITABLE.includes(before.status as PoStatus)) throw new Error("Une commande validée ne se modifie plus : annulez-la et refaites-en une.");
        const totals = await writeLines(tx, id, data, byId);
        // Modifier une commande en attente la renvoie en brouillon : la validation portait sur l'ancien contenu.
        await tx
          .update(schema.purchaseOrder)
          .set({ ...head, exchangeRate: String(head.exchangeRate), shippingCost: String(head.shippingCost), shippingTaxRate: String(head.shippingTaxRate), ...totals, status: "draft", updatedAt: new Date() })
          .where(eq(schema.purchaseOrder.id, id));
        await writeAudit(tx, me, {
          action: "update",
          entity: "purchase_order",
          entityId: String(id),
          summary: `Commande ${before.number} modifiée : ${lines.length} ligne(s), ${formatMoney(totals.t.ttc, data.currency)} TTC${before.status === "pending" ? " (repassée en brouillon)" : ""}`,
        });
      } else {
        const [po] = await tx
          .insert(schema.purchaseOrder)
          .values({
            ...head,
            exchangeRate: String(head.exchangeRate),
            shippingCost: String(head.shippingCost),
            shippingTaxRate: String(head.shippingTaxRate),
            number: await nextDocumentNumber(tx, "BCF", moroccoYear()),
            createdBy: me.id,
            createdByName: me.name,
          })
          .returning();
        newId = po.id;
        const totals = await writeLines(tx, po.id, data, byId);
        await tx.update(schema.purchaseOrder).set(totals).where(eq(schema.purchaseOrder.id, po.id));
        await writeAudit(tx, me, {
          action: "create",
          entity: "purchase_order",
          entityId: String(po.id),
          summary: `Commande ${po.number} créée : ${lines.length} ligne(s), ${formatMoney(totals.t.ttc, data.currency)} TTC`,
        });
      }
    });
    revalidatePath("/achats/commandes", "layout");
    if (id) return { ok: true, message: "Commande enregistrée." };
  } catch (e) {
    return failure(e);
  }
  redirect(`/achats/commandes/${newId}`);
}

async function lockOrder(tx: Tx, id: number) {
  const [po] = await tx.select().from(schema.purchaseOrder).where(eq(schema.purchaseOrder.id, id)).for("update");
  if (!po) throw new Error("Commande introuvable.");
  return po;
}

const done = (id: number, message: string): ActionState => {
  revalidatePath("/achats/commandes", "layout");
  revalidatePath(`/achats/commandes/${id}`);
  return { ok: true, message };
};

/**
 * Validation : sous le seuil (Paramètres), l'acheteur valide lui-même ; au-delà, la commande attend
 * la validation de la direction (SFD 7.2).
 */
export async function submitOrder(id: number, _: ActionState, __: FormData): Promise<ActionState> {
  try {
    const me = await buyer("edit");
    const limit = await thresholdValue("purchase_order", 50000);
    let msg = "";
    await db.transaction(async (tx) => {
      const po = await lockOrder(tx, id);
      if (po.status !== "draft") throw new Error("Seul un brouillon se soumet à validation.");
      const n = (await tx.select({ id: schema.purchaseOrderLine.id }).from(schema.purchaseOrderLine).where(eq(schema.purchaseOrderLine.orderId, id))).length;
      if (!n) throw new Error("La commande n'a aucune ligne.");
      const over = Number(po.totalHtMad) > limit;
      if (over && !canValidate(me)) {
        await tx.update(schema.purchaseOrder).set({ status: "pending", updatedAt: new Date() }).where(eq(schema.purchaseOrder.id, id));
        await writeAudit(tx, me, {
          action: "submit",
          entity: "purchase_order",
          entityId: String(id),
          summary: `Commande ${po.number} soumise à la direction : ${formatMoney(po.totalHtMad, "MAD")} HT, au-delà du seuil de ${formatMoney(limit, "MAD")}`,
        });
        msg = "Montant au-delà du seuil : la commande attend la validation de la direction.";
      } else {
        await tx.update(schema.purchaseOrder).set({ status: "approved", approvedByName: me.name, approvedAt: new Date(), updatedAt: new Date() }).where(eq(schema.purchaseOrder.id, id));
        await writeAudit(tx, me, { action: "validate", entity: "purchase_order", entityId: String(id), summary: `Commande ${po.number} validée (${formatMoney(po.totalHtMad, "MAD")} HT)` });
        msg = "Commande validée : elle peut être envoyée au fournisseur.";
      }
    });
    return done(id, msg);
  } catch (e) {
    return failure(e);
  }
}

const canValidate = (me: CurrentUser) => me.permissions.has("purchases:validate");

export async function approveOrder(id: number, _: ActionState, __: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("purchases", "validate");
    await db.transaction(async (tx) => {
      const po = await lockOrder(tx, id);
      if (po.status !== "pending") throw new Error("Cette commande n'attend pas de validation.");
      await tx.update(schema.purchaseOrder).set({ status: "approved", approvedByName: me.name, approvedAt: new Date(), updatedAt: new Date() }).where(eq(schema.purchaseOrder.id, id));
      await writeAudit(tx, me, { action: "validate", entity: "purchase_order", entityId: String(id), summary: `Commande ${po.number} validée par la direction (${formatMoney(po.totalHtMad, "MAD")} HT)` });
    });
    return done(id, "Commande validée.");
  } catch (e) {
    return failure(e);
  }
}

export async function rejectOrder(id: number, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("purchases", "validate");
    const why = s(form, "why").trim();
    if (why.length < 3) return { ok: false, message: "Vérifiez les champs signalés.", fieldErrors: { why: "Indiquez la raison du refus." } };
    await db.transaction(async (tx) => {
      const po = await lockOrder(tx, id);
      if (po.status !== "pending") throw new Error("Cette commande n'attend pas de validation.");
      await tx.update(schema.purchaseOrder).set({ status: "draft", updatedAt: new Date() }).where(eq(schema.purchaseOrder.id, id));
      await writeAudit(tx, me, { action: "reject", entity: "purchase_order", entityId: String(id), summary: `Commande ${po.number} refusée, renvoyée en brouillon : ${why.slice(0, 300)}` });
    });
    return done(id, "Commande renvoyée en brouillon.");
  } catch (e) {
    return failure(e);
  }
}

export async function markSent(id: number, _: ActionState, __: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("purchases", "edit");
    await db.transaction(async (tx) => {
      const po = await lockOrder(tx, id);
      if (po.status !== "approved") throw new Error("Seule une commande validée s'envoie.");
      await tx.update(schema.purchaseOrder).set({ status: "sent", sentAt: new Date(), updatedAt: new Date() }).where(eq(schema.purchaseOrder.id, id));
      await writeAudit(tx, me, { action: "send", entity: "purchase_order", entityId: String(id), summary: `Commande ${po.number} marquée envoyée au fournisseur` });
    });
    return done(id, "Commande marquée envoyée.");
  } catch (e) {
    return failure(e);
  }
}

export async function cancelOrder(id: number, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("purchases", "edit");
    const why = s(form, "why").trim();
    if (why.length < 3) return { ok: false, message: "Vérifiez les champs signalés.", fieldErrors: { why: "Indiquez la raison de l'annulation." } };
    await db.transaction(async (tx) => {
      const po = await lockOrder(tx, id);
      if (!CANCELLABLE.includes(po.status as PoStatus)) throw new Error(`Une commande « ${PO_STATUS[po.status as PoStatus]?.label ?? po.status} » ne s'annule pas.`);
      const lines = await tx.select().from(schema.purchaseOrderLine).where(eq(schema.purchaseOrderLine.orderId, id));
      if (lines.some((l) => Number(l.receivedQty) > 0)) throw new Error("Des produits ont déjà été réceptionnés : la commande ne s'annule plus.");
      await tx.update(schema.purchaseOrder).set({ status: "cancelled", cancelledAt: new Date(), cancelReason: why.slice(0, 500), updatedAt: new Date() }).where(eq(schema.purchaseOrder.id, id));
      await writeAudit(tx, me, { action: "cancel", entity: "purchase_order", entityId: String(id), summary: `Commande ${po.number} annulée : ${why.slice(0, 300)}` });
    });
    return done(id, "Commande annulée.");
  } catch (e) {
    return failure(e);
  }
}
