"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import { db, schema, type Tx } from "@/db";
import { assertPermission } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { failure, fromZod, type ActionState } from "@/lib/action-state";
import { todayMorocco } from "@/lib/lots";
import { nextDocumentNumber } from "@/lib/numbering";
import { unpaidInvoicesTotal } from "@/lib/sales-invoice";
import { formatMoney } from "@/lib/purchase";
import { effectiveStatus, lineHt, maxDiscountOf, quoteTotals } from "@/lib/quote";
import { depositAmount, needsDirection, nextStage, SO_CANCELLABLE, SO_EDITABLE, SO_OPEN, type SoStatus } from "@/lib/sales-order";
import { thresholdValue } from "@/lib/settings";
import { moroccoYear, releaseOrder, reserveOrder } from "@/lib/stock-moves";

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
  quantity: num(1e9, "Quantité invalide.", 3).refine((n) => n > 0, "Quantité positive attendue."),
  unitPrice: num(1e10, "Prix invalide.", 4),
  discountPct: num(100, "Remise entre 0 et 100 %.", 2),
  taxRate: num(100, "Taux de TVA invalide.", 2),
});
const orderInput = z
  .object({
    customerId: z.string().min(1, "Choisissez un client."),
    kind: z.enum(["standard", "custom"]),
    orderDate: z.iso.date("Date invalide."),
    expectedDate: z.union([z.literal(""), z.iso.date("Date invalide.")]).transform((v) => v || null),
    paymentTerms: z.string().trim().max(300),
    deliveryTerms: z.string().trim().max(300),
    notes: z.string().trim().max(3000),
    caseRef: z.string().trim().max(80),
    depositPct: z.union([z.literal(""), num(100, "Acompte entre 0 et 100 %.", 2)]),
    lines: z.array(lineInput).min(1, "Ajoutez au moins une ligne.").max(200, "200 lignes au plus."),
  })
  .superRefine((v, ctx) => {
    if (v.kind === "custom") {
      if (!v.caseRef) ctx.addIssue({ code: "custom", path: ["caseRef"], message: "Référence de cas du praticien obligatoire." });
      if (v.depositPct === "" || v.depositPct <= 0) ctx.addIssue({ code: "custom", path: ["depositPct"], message: "Pourcentage d'acompte obligatoire." });
    }
  });
type OrderData = z.infer<typeof orderInput>;

const s = (f: FormData, k: string) => String(f.get(k) ?? "");

function parse(form: FormData) {
  let lines: unknown = [];
  try {
    lines = JSON.parse(s(form, "lines") || "[]");
  } catch {
    lines = [];
  }
  const parsed = orderInput.safeParse({
    customerId: s(form, "customerId"),
    kind: s(form, "kind") || "standard",
    orderDate: s(form, "orderDate"),
    expectedDate: s(form, "expectedDate"),
    paymentTerms: s(form, "paymentTerms"),
    deliveryTerms: s(form, "deliveryTerms"),
    notes: s(form, "notes"),
    caseRef: s(form, "caseRef"),
    depositPct: s(form, "depositPct"),
    lines,
  });
  if (parsed.success) return parsed;
  const issue = parsed.error.issues.find((i) => i.path[0] === "lines" && typeof i.path[1] === "number");
  return { success: false as const, error: parsed.error, lineMessage: issue ? `Ligne ${Number(issue.path[1]) + 1} : ${issue.message}` : undefined };
}

async function checkRefs(tx: Tx, data: OrderData) {
  const [c] = await tx.select().from(schema.customer).where(eq(schema.customer.id, data.customerId));
  if (!c) throw new Error("Client inconnu.");
  if (!c.active) throw new Error("Ce client est désactivé.");
  const prods = await tx.select().from(schema.product).where(inArray(schema.product.id, [...new Set(data.lines.map((l) => l.productId))]));
  const byId = new Map(prods.map((p) => [p.id, p]));
  data.lines.forEach((l, i) => {
    const p = byId.get(l.productId);
    if (!p) throw new Error(`Ligne ${i + 1} : produit inconnu.`);
    if (!p.active) throw new Error(`Ligne ${i + 1} : produit ${p.reference} désactivé.`);
    if (data.kind === "custom" && !p.customMade) throw new Error(`Ligne ${i + 1} : ${p.reference} n'est pas un produit sur mesure.`);
    if (data.kind === "standard" && p.customMade) throw new Error(`Ligne ${i + 1} : ${p.reference} est fabriqué sur mesure, utilisez une commande sur mesure.`);
    if (p.tracking === "serial" && !Number.isInteger(l.quantity)) throw new Error(`Ligne ${i + 1} : ${p.reference} se vend en unités entières.`);
  });
  return byId;
}

async function writeLines(tx: Tx, orderId: number, data: OrderData, byId: Map<string, typeof schema.product.$inferSelect>) {
  await tx.delete(schema.salesOrderLine).where(eq(schema.salesOrderLine.orderId, orderId));
  await tx.insert(schema.salesOrderLine).values(
    data.lines.map((l, i) => ({
      orderId,
      position: i + 1,
      productId: l.productId,
      designation: byId.get(l.productId)!.designation,
      quantity: String(l.quantity),
      unitPrice: String(l.unitPrice),
      discountPct: String(l.discountPct),
      taxRate: String(l.taxRate),
      lineHt: String(lineHt(l)),
    })),
  );
  const t = quoteTotals(data.lines);
  return { totalHt: String(t.ht), totalTax: String(t.tax), totalTtc: String(t.ttc), maxDiscount: String(maxDiscountOf(data.lines)), t };
}

const head = (d: OrderData) => ({
  customerId: d.customerId,
  kind: d.kind,
  orderDate: d.orderDate,
  expectedDate: d.expectedDate,
  paymentTerms: d.paymentTerms,
  deliveryTerms: d.deliveryTerms,
  notes: d.notes,
  caseRef: d.kind === "custom" ? d.caseRef : "",
  depositPct: d.kind === "custom" && d.depositPct !== "" ? String(d.depositPct) : null,
});

export async function saveOrder(id: number | null, _: ActionState, form: FormData): Promise<ActionState> {
  let newId = 0;
  try {
    const me = await assertPermission("sales", id ? "edit" : "create");
    const parsed = parse(form);
    if (!parsed.success) {
      const st = fromZod(parsed.error);
      return { ...st, message: ("lineMessage" in parsed && parsed.lineMessage) || st.message };
    }
    const data = parsed.data;
    await db.transaction(async (tx) => {
      const byId = await checkRefs(tx, data);
      if (id) {
        const [before] = await tx.select().from(schema.salesOrder).where(eq(schema.salesOrder.id, id)).for("update");
        if (!before) throw new Error("Commande introuvable.");
        if (!SO_EDITABLE.includes(before.status as SoStatus)) throw new Error("Une commande confirmée ne se modifie plus : annulez-la et refaites-en une.");
        const totals = await writeLines(tx, id, data, byId);
        await tx.update(schema.salesOrder).set({ ...head(data), ...totals, status: "draft", updatedAt: new Date() }).where(eq(schema.salesOrder.id, id));
        await writeAudit(tx, me, { action: "update", entity: "sales_order", entityId: String(id), summary: `Commande ${before.number} modifiée : ${data.lines.length} ligne(s), ${formatMoney(totals.t.ttc, "MAD")} TTC${before.status === "pending" ? " (repassée en brouillon)" : ""}` });
      } else {
        const number = await nextDocumentNumber(tx, "BC", moroccoYear());
        const [o] = await tx.insert(schema.salesOrder).values({ ...head(data), number, createdBy: me.id, createdByName: me.name }).returning();
        newId = o.id;
        const totals = await writeLines(tx, o.id, data, byId);
        await tx.update(schema.salesOrder).set(totals).where(eq(schema.salesOrder.id, o.id));
        await writeAudit(tx, me, { action: "create", entity: "sales_order", entityId: String(o.id), summary: `Commande ${number}${data.kind === "custom" ? " sur mesure" : ""} créée : ${data.lines.length} ligne(s), ${formatMoney(totals.t.ttc, "MAD")} TTC` });
      }
    });
    revalidatePath("/ventes/commandes", "layout");
    if (id) return { ok: true, message: "Commande enregistrée." };
  } catch (e) {
    return failure(e);
  }
  redirect(`/ventes/commandes/${newId}`);
}

/** Transformation d'un devis validé en commande : un devis expiré doit d'abord être revalidé (SFD 9.2). */
export async function orderFromQuote(quoteId: number, _: ActionState, __: FormData): Promise<ActionState> {
  let newId = 0;
  try {
    const me = await assertPermission("sales", "create");
    await db.transaction(async (tx) => {
      const [q] = await tx.select().from(schema.quote).where(eq(schema.quote.id, quoteId)).for("update");
      if (!q) throw new Error("Devis introuvable.");
      if (!["approved", "sent"].includes(q.status)) throw new Error("Seul un devis validé ou envoyé se transforme en commande.");
      if (effectiveStatus(q.status, q.validUntil, todayMorocco()) === "expired") throw new Error("Ce devis est expiré : la direction doit le revalider avant de le transformer.");
      const [dup] = await tx.select({ n: schema.salesOrder.number }).from(schema.salesOrder).where(and(eq(schema.salesOrder.quoteId, quoteId), ne(schema.salesOrder.status, "cancelled")));
      if (dup) throw new Error(`Ce devis a déjà donné la commande ${dup.n}.`);
      const lines = await tx.select().from(schema.quoteLine).where(eq(schema.quoteLine.quoteId, quoteId)).orderBy(schema.quoteLine.position);
      const prods = await tx.select().from(schema.product).where(inArray(schema.product.id, lines.map((l) => l.productId)));
      if (prods.some((p) => p.customMade) && !prods.every((p) => p.customMade)) throw new Error("Ce devis mélange produits sur mesure et produits en stock : scindez-le en deux commandes.");
      const custom = prods.length > 0 && prods.every((p) => p.customMade);
      const number = await nextDocumentNumber(tx, "BC", moroccoYear());
      const [o] = await tx
        .insert(schema.salesOrder)
        .values({
          number,
          customerId: q.customerId,
          quoteId: q.id,
          kind: custom ? "custom" : "standard",
          orderDate: todayMorocco(),
          paymentTerms: q.paymentTerms,
          deliveryTerms: q.deliveryTerms,
          notes: q.notes,
          totalHt: q.totalHt,
          totalTax: q.totalTax,
          totalTtc: q.totalTtc,
          maxDiscount: q.maxDiscount,
          createdBy: me.id,
          createdByName: me.name,
        })
        .returning();
      newId = o.id;
      if (lines.length) await tx.insert(schema.salesOrderLine).values(lines.map((l) => ({ orderId: o.id, position: l.position, productId: l.productId, designation: l.designation, quantity: l.quantity, unitPrice: l.unitPrice, discountPct: l.discountPct, taxRate: l.taxRate, lineHt: l.lineHt })));
      await tx.update(schema.quote).set({ status: "accepted", decidedAt: new Date(), closeReason: `Transformé en commande ${number}`, updatedAt: new Date() }).where(eq(schema.quote.id, quoteId));
      await writeAudit(tx, me, { action: "convert", entity: "quote", entityId: String(quoteId), summary: `Devis ${q.number} v${q.version} transformé en commande ${number}` });
      await writeAudit(tx, me, { action: "create", entity: "sales_order", entityId: String(o.id), summary: `Commande ${number} créée depuis le devis ${q.number} v${q.version} : ${formatMoney(q.totalTtc, "MAD")} TTC` });
    });
    revalidatePath("/ventes", "layout");
  } catch (e) {
    return failure(e);
  }
  redirect(`/ventes/commandes/${newId}`);
}

async function lock(tx: Tx, id: number) {
  const [o] = await tx.select().from(schema.salesOrder).where(eq(schema.salesOrder.id, id)).for("update");
  if (!o) throw new Error("Commande introuvable.");
  return o;
}
const done = (id: number, message: string): ActionState => {
  revalidatePath("/ventes", "layout");
  revalidatePath(`/ventes/commandes/${id}`);
  return { ok: true, message };
};
const why = (form: FormData) => s(form, "why").trim();
const needReason = (w: string): ActionState | null => (w.length < 3 ? { ok: false, message: "Vérifiez les champs signalés.", fieldErrors: { why: "Indiquez la raison." } } : null);

/** Encours : commandes du client confirmées et pas encore livrées, plus ses factures impayées. */
async function exposureOf(tx: Tx, customerId: string, exceptId: number) {
  const rows = await tx
    .select({ t: schema.salesOrder.totalTtc })
    .from(schema.salesOrder)
    .where(and(eq(schema.salesOrder.customerId, customerId), inArray(schema.salesOrder.status, SO_OPEN), ne(schema.salesOrder.id, exceptId)));
  return rows.reduce((a, r) => a + Number(r.t), 0) + (await unpaidInvoicesTotal(tx, customerId));
}

async function confirm(tx: Tx, o: typeof schema.salesOrder.$inferSelect, by: { name: string }) {
  if (o.kind === "standard") await reserveOrder(tx, o.id);
  await tx
    .update(schema.salesOrder)
    .set({ status: "confirmed", confirmedAt: new Date(), approvedByName: by.name, approvedAt: new Date(), customStage: o.kind === "custom" ? "deposit_pending" : "none", updatedAt: new Date() })
    .where(eq(schema.salesOrder.id, o.id));
}

/** Confirmation : réserve le stock. Une remise trop forte ou un plafond de crédit dépassé passent par la direction. */
export async function submitOrder(id: number, _: ActionState, __: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("sales", "edit");
    const discountLimit = await thresholdValue("max_discount", 10);
    let msg = "";
    await db.transaction(async (tx) => {
      const o = await lock(tx, id);
      if (o.status !== "draft") throw new Error("Seul un brouillon se confirme.");
      const [c] = await tx.select().from(schema.customer).where(eq(schema.customer.id, o.customerId));
      if (!c.active) throw new Error("Ce client est désactivé.");
      const lines = await tx.select({ id: schema.salesOrderLine.id }).from(schema.salesOrderLine).where(eq(schema.salesOrderLine.orderId, id));
      if (!lines.length) throw new Error("La commande n'a aucune ligne.");
      const reasons = needsDirection({ maxDiscount: Number(o.maxDiscount), discountLimit, creditLimit: c.creditLimit == null ? null : Number(c.creditLimit), exposure: await exposureOf(tx, o.customerId, id), ttc: Number(o.totalTtc) });
      if (reasons.length && !me.permissions.has("sales:validate")) {
        await tx.update(schema.salesOrder).set({ status: "pending", updatedAt: new Date() }).where(eq(schema.salesOrder.id, id));
        await writeAudit(tx, me, { action: "submit", entity: "sales_order", entityId: String(id), summary: `Commande ${o.number} soumise à la direction : ${reasons.join(" ; ")}` });
        msg = `Validation de la direction requise : ${reasons.join(" ; ")}.`;
      } else {
        await confirm(tx, o, me);
        await writeAudit(tx, me, { action: "confirm", entity: "sales_order", entityId: String(id), summary: `Commande ${o.number} confirmée${o.kind === "standard" ? ", stock réservé" : ", acompte à encaisser"}${reasons.length ? ` (direction : ${reasons.join(" ; ")})` : ""}` });
        msg = o.kind === "standard" ? "Commande confirmée : le stock est réservé." : "Commande confirmée : l'acompte est à encaisser avant la fabrication.";
      }
    });
    return done(id, msg);
  } catch (e) {
    return failure(e);
  }
}

export async function approveOrder(id: number, _: ActionState, __: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("sales", "validate");
    await db.transaction(async (tx) => {
      const o = await lock(tx, id);
      if (o.status !== "pending") throw new Error("Cette commande n'attend pas de validation.");
      await confirm(tx, o, me);
      await writeAudit(tx, me, { action: "confirm", entity: "sales_order", entityId: String(id), summary: `Commande ${o.number} validée par la direction et confirmée${o.kind === "standard" ? ", stock réservé" : ""}` });
    });
    return done(id, "Commande confirmée.");
  } catch (e) {
    return failure(e);
  }
}

export async function rejectOrder(id: number, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("sales", "validate");
    const w = why(form);
    const bad = needReason(w);
    if (bad) return bad;
    await db.transaction(async (tx) => {
      const o = await lock(tx, id);
      if (o.status !== "pending") throw new Error("Cette commande n'attend pas de validation.");
      await tx.update(schema.salesOrder).set({ status: "draft", updatedAt: new Date() }).where(eq(schema.salesOrder.id, id));
      await writeAudit(tx, me, { action: "reject", entity: "sales_order", entityId: String(id), summary: `Commande ${o.number} refusée par la direction, renvoyée en brouillon : ${w.slice(0, 300)}` });
    });
    return done(id, "Commande renvoyée en brouillon.");
  } catch (e) {
    return failure(e);
  }
}

export async function cancelOrder(id: number, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("sales", "edit");
    const w = why(form);
    const bad = needReason(w);
    if (bad) return bad;
    await db.transaction(async (tx) => {
      const o = await lock(tx, id);
      if (!SO_CANCELLABLE.includes(o.status as SoStatus)) throw new Error("Une commande livrée ou annulée ne s'annule pas.");
      const lines = await tx.select().from(schema.salesOrderLine).where(eq(schema.salesOrderLine.orderId, id));
      if (lines.some((l) => Number(l.deliveredQty) > 0)) throw new Error("Des produits ont déjà été livrés : la commande ne s'annule plus.");
      if (o.depositPaidAt && !me.permissions.has("sales:validate")) throw new Error("Un acompte a été encaissé : seule la direction annule cette commande.");
      await releaseOrder(tx, id);
      await tx.update(schema.salesOrder).set({ status: "cancelled", cancelledAt: new Date(), cancelReason: w.slice(0, 500), updatedAt: new Date() }).where(eq(schema.salesOrder.id, id));
      await writeAudit(tx, me, { action: "cancel", entity: "sales_order", entityId: String(id), summary: `Commande ${o.number} annulée, réservations libérées${o.depositPaidAt ? " (acompte encaissé : à rembourser ou à convertir en avoir)" : ""} : ${w.slice(0, 300)}` });
    });
    return done(id, "Commande annulée.");
  } catch (e) {
    return failure(e);
  }
}

/* Circuit des implants sur mesure (Q7). L'encaissement sera relié aux paiements en phase 5. */
type CustomAction = "deposit" | "start" | "finish" | "balance";
async function advance(id: number, action: CustomAction, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission(action === "deposit" || action === "balance" ? "payments" : "sales", action === "deposit" || action === "balance" ? "create" : "edit");
    const day = s(form, "day") || todayMorocco();
    const ref = s(form, "ref").trim().slice(0, 120);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > todayMorocco()) return { ok: false, message: "Vérifiez les champs signalés.", fieldErrors: { day: "Date invalide." } };
    if ((action === "deposit" || action === "balance") && !ref) return { ok: false, message: "Vérifiez les champs signalés.", fieldErrors: { ref: "Indiquez la référence du paiement (chèque, virement…)." } };
    let msg = "";
    await db.transaction(async (tx) => {
      const o = await lock(tx, id);
      if (o.kind !== "custom") throw new Error("Cette commande n'est pas sur mesure.");
      if (o.status !== "confirmed") throw new Error("La commande doit être confirmée.");
      const stage = nextStage(o.customStage, action);
      const patch: Partial<typeof schema.salesOrder.$inferInsert> = { customStage: stage, updatedAt: new Date() };
      if (action === "deposit") Object.assign(patch, { depositPaidAt: day, depositRef: ref });
      if (action === "start") patch.productionStartedAt = day;
      if (action === "finish") patch.productionDoneAt = day;
      if (action === "balance") Object.assign(patch, { balancePaidAt: day, balanceRef: ref });
      await tx.update(schema.salesOrder).set(patch).where(eq(schema.salesOrder.id, id));
      const dep = depositAmount(Number(o.totalTtc), Number(o.depositPct ?? 0));
      const text = { deposit: `acompte de ${formatMoney(dep, "MAD")} encaissé (${ref})`, start: "fabrication lancée", finish: "fabrication terminée, solde à encaisser", balance: `solde de ${formatMoney(Number(o.totalTtc) - dep, "MAD")} encaissé (${ref}), prête à livrer` }[action];
      await writeAudit(tx, me, { action: `custom_${action}`, entity: "sales_order", entityId: String(id), summary: `Commande ${o.number} : ${text}` });
      msg = text.charAt(0).toUpperCase() + text.slice(1) + ".";
    });
    return done(id, msg);
  } catch (e) {
    return failure(e);
  }
}
export async function recordDeposit(id: number, _: ActionState, form: FormData): Promise<ActionState> {
  return advance(id, "deposit", form);
}
export async function startProduction(id: number, _: ActionState, form: FormData): Promise<ActionState> {
  return advance(id, "start", form);
}
export async function finishProduction(id: number, _: ActionState, form: FormData): Promise<ActionState> {
  return advance(id, "finish", form);
}
export async function recordBalance(id: number, _: ActionState, form: FormData): Promise<ActionState> {
  return advance(id, "balance", form);
}
