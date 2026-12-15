import { and, eq, inArray, isNull, max, sql } from "drizzle-orm";
import type { Tx } from "@/db";
import * as schema from "@/db/schema";
import { dueDateFor, depositLines } from "@/lib/invoice-rules";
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
