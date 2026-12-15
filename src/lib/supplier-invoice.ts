import { and, eq, inArray, ne } from "drizzle-orm";
import type { Tx } from "@/db";
import * as schema from "@/db/schema";
import { todayMorocco } from "@/lib/lots";
import { nextDocumentNumber } from "@/lib/numbering";
import { lineHt, orderTotals } from "@/lib/purchase";
import { moroccoYear, StockError } from "@/lib/stock-moves";

export { INVOICE_STATUS, isInvoiceStatus, type InvoiceStatus } from "@/lib/supplier-invoice-status";

/** Commandes qui peuvent recevoir une facture (une facture d'acompte avant réception est permise, mais signalée). */
export const INVOICEABLE = ["approved", "sent", "partial", "received"];

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const r4 = (n: number) => Math.round(n * 10000) / 10000;

export type ReconcileLine = {
  position: number;
  ordered: number;
  received: number;
  /** Déjà facturé sur d'autres factures non annulées. */
  invoicedBefore: number;
  quantity: number;
  orderNetPrice: number;
  netPrice: number;
  orderTaxRate: number;
  taxRate: number;
};

/**
 * Rapprochement commande / réception / facture : renvoie la liste des écarts, vide si tout concorde.
 * Quantité facturée (cumulée) comparée à la quantité reçue et commandée ; prix net et taux de TVA
 * comparés à la commande ; transport facturé (cumulé) comparé à la commande.
 */
export function reconcile(lines: ReconcileLine[], shipping: { ordered: number; invoicedBefore: number; invoiced: number }) {
  const gaps: string[] = [];
  for (const l of lines) {
    const total = r3(l.invoicedBefore + l.quantity);
    if (total > l.ordered) gaps.push(`Ligne ${l.position} : ${total} facturé(s) pour ${l.ordered} commandé(s).`);
    else if (total > l.received) gaps.push(`Ligne ${l.position} : ${total} facturé(s) pour ${l.received} reçu(s).`);
    if (Math.abs(l.netPrice - l.orderNetPrice) > 0.005) gaps.push(`Ligne ${l.position} : prix net facturé ${r4(l.netPrice)} au lieu de ${r4(l.orderNetPrice)}.`);
    if (l.taxRate !== l.orderTaxRate) gaps.push(`Ligne ${l.position} : TVA ${l.taxRate} % au lieu de ${l.orderTaxRate} %.`);
  }
  const ship = Math.round((shipping.invoicedBefore + shipping.invoiced) * 100) / 100;
  if (ship > shipping.ordered + 0.005) gaps.push(`Transport : ${ship} facturé pour ${shipping.ordered} prévu à la commande.`);
  return gaps;
}

export type InvoiceLineInput = { orderLineId: number; quantity: number; unitPrice: number; discountPct: number; taxRate: number };
export type InvoiceInput = {
  orderId: number;
  supplierRef: string;
  invoiceDate: string;
  dueDate: string | null;
  exchangeRate: number;
  shippingCost: number;
  shippingTaxRate: number;
  notes: string;
  lines: InvoiceLineInput[];
  file: { key: string; name: string; mime: string; size: number } | null;
};
type Me = { id: string; name: string };

/** Quantités et transport déjà facturés sur une commande (factures non annulées, sauf `except`). */
export async function invoicedSoFar(tx: Tx, orderId: number, except?: number) {
  const conds = [eq(schema.supplierInvoice.orderId, orderId), ne(schema.supplierInvoice.status, "cancelled")];
  if (except) conds.push(ne(schema.supplierInvoice.id, except));
  const invs = await tx.select().from(schema.supplierInvoice).where(and(...conds));
  const qty = new Map<number, number>();
  if (invs.length) {
    const ls = await tx.select().from(schema.supplierInvoiceLine).where(inArray(schema.supplierInvoiceLine.invoiceId, invs.map((i) => i.id)));
    for (const l of ls) qty.set(l.orderLineId, r3((qty.get(l.orderLineId) ?? 0) + Number(l.quantity)));
  }
  return { qty, shipping: invs.reduce((s, i) => s + Number(i.shippingCost), 0), invoices: invs };
}

export async function createInvoice(tx: Tx, me: Me, input: InvoiceInput) {
  const [po] = await tx.select().from(schema.purchaseOrder).where(eq(schema.purchaseOrder.id, input.orderId)).for("update");
  if (!po) throw new StockError("Commande introuvable.");
  if (!INVOICEABLE.includes(po.status)) throw new StockError("Seule une commande validée, envoyée ou réceptionnée reçoit une facture.");
  if (!input.supplierRef) throw new StockError("Indiquez le n° de facture du fournisseur.");
  if (input.invoiceDate > todayMorocco()) throw new StockError("La date de facture ne peut pas être dans le futur.");
  if (input.dueDate && input.dueDate < input.invoiceDate) throw new StockError("L'échéance précède la date de facture.");
  if (!(input.exchangeRate > 0)) throw new StockError("Taux de change invalide.");
  const [dup] = await tx
    .select({ number: schema.supplierInvoice.number })
    .from(schema.supplierInvoice)
    .where(and(eq(schema.supplierInvoice.supplierId, po.supplierId), eq(schema.supplierInvoice.supplierRef, input.supplierRef)));
  if (dup) throw new StockError(`Cette facture du fournisseur est déjà saisie (${dup.number}).`);

  const lines = input.lines.filter((l) => l.quantity > 0);
  if (!lines.length && !(input.shippingCost > 0)) throw new StockError("Saisissez au moins une ligne facturée.");
  const orderLines = await tx.select().from(schema.purchaseOrderLine).where(eq(schema.purchaseOrderLine.orderId, po.id));
  const byId = new Map(orderLines.map((l) => [l.id, l]));
  if (new Set(lines.map((l) => l.orderLineId)).size !== lines.length) throw new StockError("Une ligne de commande apparaît deux fois.");
  const before = await invoicedSoFar(tx, po.id);

  const rec: ReconcileLine[] = lines.map((l) => {
    const ol = byId.get(l.orderLineId);
    if (!ol) throw new StockError("Ligne de commande inconnue.");
    if (l.unitPrice < 0 || l.discountPct < 0 || l.discountPct > 100 || l.taxRate < 0 || l.taxRate > 100) throw new StockError(`Ligne ${ol.position} : prix, remise ou TVA invalide.`);
    return {
      position: ol.position,
      ordered: Number(ol.quantity),
      received: Number(ol.receivedQty),
      invoicedBefore: before.qty.get(ol.id) ?? 0,
      quantity: l.quantity,
      orderNetPrice: r4(Number(ol.unitPrice) * (1 - Number(ol.discountPct) / 100)),
      netPrice: r4(l.unitPrice * (1 - l.discountPct / 100)),
      orderTaxRate: Number(ol.taxRate),
      taxRate: l.taxRate,
    };
  });
  const gaps = reconcile(rec, { ordered: Number(po.shippingCost), invoicedBefore: before.shipping, invoiced: input.shippingCost });
  const t = orderTotals(lines, input.shippingCost, input.shippingTaxRate, input.exchangeRate);

  const number = await nextDocumentNumber(tx, "FFR", moroccoYear());
  const [inv] = await tx
    .insert(schema.supplierInvoice)
    .values({
      number,
      supplierRef: input.supplierRef,
      supplierId: po.supplierId,
      orderId: po.id,
      invoiceDate: input.invoiceDate,
      dueDate: input.dueDate,
      currency: po.currency,
      exchangeRate: String(input.exchangeRate),
      shippingCost: String(input.shippingCost),
      shippingTaxRate: String(input.shippingTaxRate),
      totalHt: String(t.ht),
      totalTax: String(t.tax),
      totalTtc: String(t.ttc),
      totalTtcMad: String(Math.round(t.ttc * input.exchangeRate * 100) / 100),
      gaps: gaps.join("\n"),
      status: gaps.length ? "pending" : "approved",
      approvedByName: gaps.length ? null : "Rapprochement automatique",
      approvedAt: gaps.length ? null : new Date(),
      notes: input.notes,
      fileKey: input.file?.key ?? null,
      fileName: input.file?.name ?? null,
      fileMime: input.file?.mime ?? null,
      fileSize: input.file?.size ?? null,
      createdBy: me.id,
      createdByName: me.name,
    })
    .returning();
  if (lines.length) {
    await tx.insert(schema.supplierInvoiceLine).values(
      lines.map((l) => ({
        invoiceId: inv.id,
        orderLineId: l.orderLineId,
        productId: byId.get(l.orderLineId)!.productId,
        quantity: String(l.quantity),
        unitPrice: String(l.unitPrice),
        discountPct: String(l.discountPct),
        taxRate: String(l.taxRate),
        lineHt: String(lineHt(l)),
      })),
    );
  }
  return { invoice: inv, order: po, gaps };
}

export async function approveInvoice(tx: Tx, me: Me, id: number, note: string) {
  const [inv] = await tx.select().from(schema.supplierInvoice).where(eq(schema.supplierInvoice.id, id)).for("update");
  if (!inv) throw new StockError("Facture introuvable.");
  if (inv.status !== "pending") throw new StockError("Seule une facture en écart se valide.");
  await tx.update(schema.supplierInvoice).set({ status: "approved", approvedByName: me.name, approvedAt: new Date(), approvalNote: note }).where(eq(schema.supplierInvoice.id, id));
  return inv;
}

/** Annulation d'une facture saisie par erreur. Les paiements fournisseurs (phase 6) l'interdiront une fois la facture réglée. */
export async function cancelInvoice(tx: Tx, id: number, reason: string) {
  const [inv] = await tx.select().from(schema.supplierInvoice).where(eq(schema.supplierInvoice.id, id)).for("update");
  if (!inv) throw new StockError("Facture introuvable.");
  if (inv.status === "cancelled") throw new StockError("Cette facture est déjà annulée.");
  // Le n° du fournisseur est libéré pour une nouvelle saisie corrigée.
  await tx
    .update(schema.supplierInvoice)
    .set({ status: "cancelled", cancelledAt: new Date(), cancelReason: reason, supplierRef: `${inv.supplierRef} (annulée ${inv.number})` })
    .where(eq(schema.supplierInvoice.id, id));
  return inv;
}
