import { and, eq, inArray, isNull, max, sql } from "drizzle-orm";
import type { Tx } from "@/db";
import * as schema from "@/db/schema";
import { recomputePaid } from "@/lib/customer-payment";
import { creditQuantities, depositLines, dueDateFor } from "@/lib/invoice-rules";
import { nextDocumentNumber } from "@/lib/numbering";
import { lineHt, quoteTotals } from "@/lib/quote";
import { moroccoYear } from "@/lib/stock-moves";

/** Création, validation et suivi des factures clients (SFD 10). Aucun accès au stock : la livraison l'a déjà sorti. */
type Me = { id: string; name: string };
type Line = { productId: string | null; orderLineId: number | null; designation: string; quantity: number; unitPrice: number; discountPct: number; taxRate: number };

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Casablanca" }).format(new Date());

async function insertInvoice(
  tx: Tx,
  me: Me,
  head: { kind: "invoice" | "proforma"; purpose: string; customerId: string; orderId: number | null; invoiceDate: string; paymentTerms: string; notes: string },
  lines: Line[],
) {
  const [c] = await tx.select().from(schema.customer).where(eq(schema.customer.id, head.customerId));
  if (!c) throw new Error("Client inconnu.");
  if (!c.active) throw new Error("Ce client est désactivé.");
  const t = quoteTotals(lines);
  const [inv] = await tx
    .insert(schema.salesInvoice)
    .values({
      ...head,
      dueDate: dueDateFor(head.invoiceDate, c.paymentDays),
      paymentTerms: head.paymentTerms || c.paymentTerms,
      totalHt: String(t.ht),
      totalTax: String(t.tax),
      totalTtc: String(t.ttc),
      createdBy: me.id,
      createdByName: me.name,
    })
    .returning();
  if (lines.length) {
    await tx.insert(schema.salesInvoiceLine).values(
      lines.map((l, i) => ({ invoiceId: inv.id, position: i + 1, productId: l.productId, orderLineId: l.orderLineId, designation: l.designation, quantity: String(l.quantity), unitPrice: String(l.unitPrice), discountPct: String(l.discountPct), taxRate: String(l.taxRate), lineHt: String(lineHt(l)) })),
    );
  }
  return inv;
}

/** Facture qui regroupe un ou plusieurs bons de livraison livrés du même client (SFD 10.3). */
export async function createFromDeliveries(tx: Tx, me: Me, input: { customerId: string; deliveryIds: number[]; invoiceDate: string; notes: string }) {
  if (!input.deliveryIds.length) throw new Error("Choisissez au moins un bon de livraison.");
  const dels = await tx.select().from(schema.delivery).where(inArray(schema.delivery.id, input.deliveryIds)).for("update");
  if (dels.length !== new Set(input.deliveryIds).size) throw new Error("Bon de livraison introuvable.");
  for (const d of dels) {
    if (d.customerId !== input.customerId) throw new Error(`Le bon ${d.number} n'est pas à ce client : une facture ne regroupe que les bons d'un même client.`);
    if (d.status !== "delivered") throw new Error(`Le bon ${d.number} est annulé.`);
    if (d.invoiceId) throw new Error(`Le bon ${d.number} est déjà facturé.`);
  }
  const items = await tx
    .select({ i: schema.deliveryItem, l: schema.salesOrderLine, orderNumber: schema.salesOrder.number, orderId: schema.salesOrder.id, kind: schema.salesOrder.kind })
    .from(schema.deliveryItem)
    .innerJoin(schema.salesOrderLine, eq(schema.salesOrderLine.id, schema.deliveryItem.orderLineId))
    .innerJoin(schema.salesOrder, eq(schema.salesOrder.id, schema.salesOrderLine.orderId))
    .where(inArray(schema.deliveryItem.deliveryId, dels.map((d) => d.id)))
    .orderBy(schema.salesOrderLine.orderId, schema.salesOrderLine.position);
  const byLine = new Map<number, Line>();
  for (const { i, l } of items) {
    const cur = byLine.get(l.id);
    if (cur) cur.quantity = Math.round((cur.quantity + Number(i.quantity)) * 1000) / 1000;
    else byLine.set(l.id, { productId: l.productId, orderLineId: l.id, designation: l.designation, quantity: Number(i.quantity), unitPrice: Number(l.unitPrice), discountPct: Number(l.discountPct), taxRate: Number(l.taxRate) });
  }
  const lines = [...byLine.values()];

  // Commande sur mesure : on déduit les acomptes déjà facturés (validés) de la facture de solde.
  const customOrders = [...new Set(items.filter((x) => x.kind === "custom").map((x) => x.orderId))];
  const deposits = customOrders.length
    ? await tx
        .select()
        .from(schema.salesInvoice)
        .where(and(inArray(schema.salesInvoice.orderId, customOrders), eq(schema.salesInvoice.purpose, "deposit"), eq(schema.salesInvoice.kind, "invoice"), inArray(schema.salesInvoice.status, ["validated", "sent"]), isNull(schema.salesInvoice.deductedById)))
        .for("update")
    : [];
  for (const dep of deposits) {
    const dl = await tx.select().from(schema.salesInvoiceLine).where(eq(schema.salesInvoiceLine.invoiceId, dep.id));
    for (const l of dl) lines.push({ productId: null, orderLineId: null, designation: `Acompte déjà facturé (${dep.number})`, quantity: 1, unitPrice: -Number(l.unitPrice), discountPct: 0, taxRate: Number(l.taxRate) });
  }
  const orderNumbers = [...new Set(items.map((x) => x.orderNumber))];
  const inv = await insertInvoice(tx, me, { kind: "invoice", purpose: deposits.length ? "balance" : "standard", customerId: input.customerId, orderId: customOrders.length === 1 && orderNumbers.length === 1 ? customOrders[0] : null, invoiceDate: input.invoiceDate, paymentTerms: "", notes: input.notes }, lines);
  await tx.update(schema.delivery).set({ invoiceId: inv.id }).where(inArray(schema.delivery.id, dels.map((d) => d.id)));
  for (const dep of deposits) await tx.update(schema.salesInvoice).set({ deductedById: inv.id }).where(eq(schema.salesInvoice.id, dep.id));
  return { invoice: inv, deliveries: dels, deposits };
}

/** Facture d'acompte d'une commande sur mesure (Q7). */
export async function createDeposit(tx: Tx, me: Me, input: { orderId: number; invoiceDate: string }) {
  const [o] = await tx.select().from(schema.salesOrder).where(eq(schema.salesOrder.id, input.orderId)).for("update");
  if (!o) throw new Error("Commande introuvable.");
  if (o.kind !== "custom") throw new Error("Seule une commande sur mesure se facture en acompte.");
  if (o.status !== "confirmed") throw new Error("La commande doit être confirmée.");
  if (!o.depositPct) throw new Error("Aucun pourcentage d'acompte sur cette commande.");
  const [dup] = await tx.select({ n: schema.salesInvoice.number, id: schema.salesInvoice.id }).from(schema.salesInvoice).where(and(eq(schema.salesInvoice.orderId, o.id), eq(schema.salesInvoice.purpose, "deposit"), eq(schema.salesInvoice.kind, "invoice"), inArray(schema.salesInvoice.status, ["draft", "validated", "sent"])));
  if (dup) throw new Error(`Cette commande a déjà une facture d'acompte${dup.n ? ` (${dup.n})` : " en brouillon"}.`);
  const ol = await tx.select().from(schema.salesOrderLine).where(eq(schema.salesOrderLine.orderId, o.id));
  // Toutes les bases, taux 0 % compris (quoteTotals les écarte des taxes).
  const bases = new Map<number, number>();
  for (const l of ol) bases.set(Number(l.taxRate), (bases.get(Number(l.taxRate)) ?? 0) + lineHt({ quantity: Number(l.quantity), unitPrice: Number(l.unitPrice), discountPct: Number(l.discountPct), taxRate: Number(l.taxRate) }));
  const taxes = [...bases.entries()].sort((x, y) => y[0] - x[0]).map(([rate, base]) => ({ rate, base }));
  const lines: Line[] = depositLines(taxes, Number(o.depositPct), o.number).map((l) => ({ productId: null, orderLineId: null, designation: l.designation, quantity: 1, unitPrice: l.unitPrice, discountPct: 0, taxRate: l.taxRate }));
  const inv = await insertInvoice(tx, me, { kind: "invoice", purpose: "deposit", customerId: o.customerId, orderId: o.id, invoiceDate: input.invoiceDate, paymentTerms: o.paymentTerms, notes: `Acompte sur la commande ${o.number}, référence de cas ${o.caseRef}.` }, lines);
  return { invoice: inv, order: o };
}

/** Facture pro forma d'une commande : hors séquence des factures, ne crée aucune créance. */
export async function createProforma(tx: Tx, me: Me, input: { orderId: number; invoiceDate: string }) {
  const [o] = await tx.select().from(schema.salesOrder).where(eq(schema.salesOrder.id, input.orderId));
  if (!o) throw new Error("Commande introuvable.");
  if (o.status === "cancelled") throw new Error("Cette commande est annulée.");
  const ol = await tx.select().from(schema.salesOrderLine).where(eq(schema.salesOrderLine.orderId, o.id)).orderBy(schema.salesOrderLine.position);
  const lines: Line[] = ol.map((l) => ({ productId: l.productId, orderLineId: l.id, designation: l.designation, quantity: Number(l.quantity), unitPrice: Number(l.unitPrice), discountPct: Number(l.discountPct), taxRate: Number(l.taxRate) }));
  const inv = await insertInvoice(tx, me, { kind: "proforma", purpose: "standard", customerId: o.customerId, orderId: o.id, invoiceDate: input.invoiceDate, paymentTerms: o.paymentTerms, notes: `Pro forma de la commande ${o.number}.` }, lines);
  return { invoice: inv, order: o };
}

/** Brouillon : date, échéance, conditions et notes se modifient ; les lignes viennent des bons. */
export async function saveDraft(tx: Tx, id: number, d: { invoiceDate: string; dueDate: string; paymentTerms: string; paymentMethod: string; notes: string }) {
  const [inv] = await tx.select().from(schema.salesInvoice).where(eq(schema.salesInvoice.id, id)).for("update");
  if (!inv) throw new Error("Facture introuvable.");
  if (inv.status !== "draft") throw new Error("Une facture validée ne se modifie plus : émettez un avoir.");
  if (d.dueDate < d.invoiceDate) throw new Error("L'échéance précède la date de la facture.");
  await tx.update(schema.salesInvoice).set({ ...d, updatedAt: new Date() }).where(eq(schema.salesInvoice.id, id));
  return inv;
}

/** Suppression d'un brouillon : sans numéro, il ne laisse pas de trou. Les bons et acomptes sont libérés. */
export async function deleteDraft(tx: Tx, id: number) {
  const [inv] = await tx.select().from(schema.salesInvoice).where(eq(schema.salesInvoice.id, id)).for("update");
  if (!inv) throw new Error("Facture introuvable.");
  if (inv.status !== "draft") throw new Error("Seul un brouillon se supprime ; une facture validée s'annule par un avoir.");
  await tx.update(schema.delivery).set({ invoiceId: null }).where(eq(schema.delivery.invoiceId, id));
  await tx.update(schema.salesInvoice).set({ deductedById: null }).where(eq(schema.salesInvoice.deductedById, id));
  await tx.delete(schema.salesInvoice).where(eq(schema.salesInvoice.id, id));
  return inv;
}

/** Validation : numéro définitif sans trou, en séquence par exercice (Q6) ; la date ne remonte pas avant la dernière facture. */
export async function validateInvoice(tx: Tx, me: Me, id: number) {
  const [inv] = await tx.select().from(schema.salesInvoice).where(eq(schema.salesInvoice.id, id)).for("update");
  if (!inv) throw new Error("Facture introuvable.");
  if (inv.status !== "draft") throw new Error("Seul un brouillon se valide.");
  if (inv.invoiceDate > today()) throw new Error("La date de la facture est dans le futur.");
  const lines = await tx.select({ id: schema.salesInvoiceLine.id }).from(schema.salesInvoiceLine).where(eq(schema.salesInvoiceLine.invoiceId, id));
  if (!lines.length) throw new Error("La facture n'a aucune ligne.");
  if (Number(inv.totalTtc) < 0) throw new Error("Le total de la facture est négatif.");
  const year = Number(inv.invoiceDate.slice(0, 4));
  if (inv.kind === "invoice") {
    // Verrou de série : deux validations simultanées passent l'une après l'autre.
    await tx.execute(sql`select pg_advisory_xact_lock(7001, ${year})`);
    const [last] = await tx
      .select({ d: max(schema.salesInvoice.invoiceDate) })
      .from(schema.salesInvoice)
      .where(and(eq(schema.salesInvoice.kind, "invoice"), sql`${schema.salesInvoice.number} is not null`, sql`extract(year from ${schema.salesInvoice.invoiceDate}) = ${year}`));
    if (last?.d && inv.invoiceDate < last.d) throw new Error(`La date doit être postérieure ou égale à celle de la dernière facture validée (${last.d}) : la séquence des numéros suit les dates.`);
  }
  const number = await nextDocumentNumber(tx, inv.kind === "proforma" ? "PRO" : "FAC", year || moroccoYear());
  await tx.update(schema.salesInvoice).set({ number, status: "validated", validatedAt: new Date(), validatedByName: me.name, updatedAt: new Date() }).where(eq(schema.salesInvoice.id, id));
  return { ...inv, number };
}

export async function markInvoiceSent(tx: Tx, id: number) {
  const [inv] = await tx.select().from(schema.salesInvoice).where(eq(schema.salesInvoice.id, id)).for("update");
  if (!inv) throw new Error("Facture introuvable.");
  if (inv.status !== "validated") throw new Error("Seule une facture validée s'envoie.");
  await tx.update(schema.salesInvoice).set({ status: "sent", sentAt: new Date(), updatedAt: new Date() }).where(eq(schema.salesInvoice.id, id));
  return inv;
}

/** Bons de livraison facturables d'un client : livrés, pas encore repris par une facture. */
export async function invoiceableDeliveries(tx: Tx, customerId: string) {
  return tx
    .select({ d: schema.delivery, order: schema.salesOrder.number })
    .from(schema.delivery)
    .innerJoin(schema.salesOrder, eq(schema.salesOrder.id, schema.delivery.orderId))
    .where(and(eq(schema.delivery.customerId, customerId), eq(schema.delivery.status, "delivered"), isNull(schema.delivery.invoiceId)))
    .orderBy(schema.delivery.id);
}

/** Reste à payer des factures validées d'un client : s'ajoute à l'encours pour le plafond de crédit. */
export async function unpaidInvoicesTotal(tx: Tx, customerId: string) {
  const [r] = await tx
    .select({ v: sql<string>`coalesce(sum(${schema.salesInvoice.totalTtc} - ${schema.salesInvoice.paidAmount}), 0)` })
    .from(schema.salesInvoice)
    .where(and(eq(schema.salesInvoice.customerId, customerId), eq(schema.salesInvoice.kind, "invoice"), inArray(schema.salesInvoice.status, ["validated", "sent"])));
  return Math.max(0, Number(r.v));
}

/** Quantité déjà créditée par ligne d'une facture. */
async function creditedByLine(tx: Tx, invoiceId: number) {
  const rows = await tx
    .select({ line: schema.salesInvoiceLine.creditedLineId, q: sql<string>`sum(${schema.salesInvoiceLine.quantity})` })
    .from(schema.salesInvoiceLine)
    .innerJoin(schema.salesInvoice, eq(schema.salesInvoice.id, schema.salesInvoiceLine.invoiceId))
    .where(and(eq(schema.salesInvoice.originId, invoiceId), eq(schema.salesInvoice.kind, "credit_note")))
    .groupBy(schema.salesInvoiceLine.creditedLineId);
  return new Map(rows.map((r) => [r.line!, Number(r.q)]));
}

/** Lignes d'une facture avec la quantité encore créditable (lignes d'acompte déduit exclues : prix négatif). */
export async function creditableLines(tx: Tx, invoiceId: number) {
  const lines = await tx.select().from(schema.salesInvoiceLine).where(eq(schema.salesInvoiceLine.invoiceId, invoiceId)).orderBy(schema.salesInvoiceLine.position);
  const done = await creditedByLine(tx, invoiceId);
  return lines.filter((l) => Number(l.unitPrice) > 0).map((l) => ({ ...l, left: Math.round((Number(l.quantity) - (done.get(l.id) ?? 0)) * 1000) / 1000 }));
}

/**
 * Avoir, total ou partiel, d'une facture validée. Il est validé et numéroté (AV) tout de suite et vient en
 * déduction du reste à payer. Une facture entièrement créditée passe « annulée par avoir ».
 * shortcut: l'avoir ne peut pas dépasser le reste à payer (pas de remboursement), à lever avec les remboursements.
 */
export async function createCreditNote(tx: Tx, me: Me, input: { invoiceId: number; date: string; reason: string; lines: { lineId: number; quantity: number }[]; returnId?: number | null }) {
  const [inv] = await tx.select().from(schema.salesInvoice).where(eq(schema.salesInvoice.id, input.invoiceId)).for("update");
  if (!inv) throw new Error("Facture introuvable.");
  if (inv.kind !== "invoice" || !inv.number || (inv.status !== "validated" && inv.status !== "sent")) throw new Error("Seule une facture validée donne lieu à un avoir.");
  if (!input.lines.length) throw new Error("Indiquez au moins une quantité à créditer.");
  const avail = new Map((await creditableLines(tx, inv.id)).map((l) => [l.id, l]));
  const picked: Line[] = [];
  const links: number[] = [];
  for (const q of input.lines) {
    const l = avail.get(q.lineId);
    if (!l) throw new Error("Ligne inconnue ou non créditable.");
    if (!(q.quantity > 0)) throw new Error("Quantité invalide.");
    if (q.quantity > l.left + 0.0005) throw new Error(`« ${l.designation} » : ${l.left} seulement restent créditables.`);
    picked.push({ productId: l.productId, orderLineId: l.orderLineId, designation: l.designation, quantity: q.quantity, unitPrice: Number(l.unitPrice), discountPct: Number(l.discountPct), taxRate: Number(l.taxRate) });
    links.push(l.id);
  }
  const t = quoteTotals(picked);
  const left = Math.round((Number(inv.totalTtc) - Number(inv.paidAmount)) * 100) / 100;
  if (t.ttc > left + 0.004) throw new Error(`L'avoir (${t.ttc.toFixed(2)} MAD) dépasse le reste à payer de la facture (${left.toFixed(2)} MAD) : annulez d'abord le paiement concerné.`);
  const number = await nextDocumentNumber(tx, "AV", Number(input.date.slice(0, 4)) || moroccoYear());
  const [cn] = await tx
    .insert(schema.salesInvoice)
    .values({ number, kind: "credit_note", status: "validated", customerId: inv.customerId, orderId: inv.orderId, originId: inv.id, returnId: input.returnId ?? null, invoiceDate: input.date, dueDate: input.date, notes: input.reason, totalHt: String(t.ht), totalTax: String(t.tax), totalTtc: String(t.ttc), createdBy: me.id, createdByName: me.name, validatedAt: new Date(), validatedByName: me.name })
    .returning();
  await tx.insert(schema.salesInvoiceLine).values(
    picked.map((l, i) => ({ invoiceId: cn.id, position: i + 1, productId: l.productId, orderLineId: l.orderLineId, creditedLineId: links[i], designation: l.designation, quantity: String(l.quantity), unitPrice: String(l.unitPrice), discountPct: String(l.discountPct), taxRate: String(l.taxRate), lineHt: String(lineHt(l)) })),
  );
  await recomputePaid(tx, [inv.id]);
  // Crédit limité au reste à payer : une facture entièrement créditée n'a reçu aucun paiement.
  const full = (await creditedTotal(tx, inv.id)) >= Number(inv.totalTtc) - 0.004;
  if (full) await tx.update(schema.salesInvoice).set({ status: "cancelled", cancelledAt: new Date(), cancelReason: `Annulée par l'avoir ${number}` }).where(eq(schema.salesInvoice.id, inv.id));
  return { creditNote: cn, invoice: inv, cancelled: full };
}

async function creditedTotal(tx: Tx, invoiceId: number) {
  const [r] = await tx
    .select({ v: sql<string>`coalesce(sum(${schema.salesInvoice.totalTtc}), 0)` })
    .from(schema.salesInvoice)
    .where(and(eq(schema.salesInvoice.originId, invoiceId), eq(schema.salesInvoice.kind, "credit_note")));
  return Number(r.v);
}

/** Avoir d'un retour accepté : crédite, sur la facture du bon d'origine, les quantités retournées. */
export async function createCreditFromReturn(tx: Tx, me: Me, returnId: number, date: string) {
  const [ret] = await tx.select().from(schema.customerReturn).where(eq(schema.customerReturn.id, returnId)).for("update");
  if (!ret) throw new Error("Retour introuvable.");
  if (ret.status !== "accepted") throw new Error("Seul un retour accepté donne lieu à un avoir.");
  const [dup] = await tx.select({ n: schema.salesInvoice.number }).from(schema.salesInvoice).where(and(eq(schema.salesInvoice.returnId, returnId), eq(schema.salesInvoice.kind, "credit_note")));
  if (dup) throw new Error(`L'avoir ${dup.n} existe déjà pour ce retour.`);
  const [d] = await tx.select().from(schema.delivery).where(eq(schema.delivery.id, ret.deliveryId));
  if (!d.invoiceId) throw new Error("Le bon d'origine n'est pas facturé : aucun avoir à émettre.");
  const [inv] = await tx.select().from(schema.salesInvoice).where(eq(schema.salesInvoice.id, d.invoiceId));
  if (inv.status === "draft") throw new Error(`La facture du bon n'est pas encore validée : validez-la, ou supprimez ce brouillon.`);
  const rl = await tx.select().from(schema.customerReturnLine).where(eq(schema.customerReturnLine.returnId, returnId));
  const avail = await creditableLines(tx, inv.id);
  const plan = creditQuantities(rl.map((x) => ({ productId: x.productId, quantity: Number(x.quantity) })), avail.map((l) => ({ id: l.id, productId: l.productId, left: l.left })));
  if (plan.missing.length) throw new Error("Une partie des produits retournés n'est plus créditable sur la facture (déjà créditée ?).");
  return createCreditNote(tx, me, { invoiceId: inv.id, date, reason: `Retour ${ret.number} : ${ret.reason}`, lines: plan.lines, returnId });
}
