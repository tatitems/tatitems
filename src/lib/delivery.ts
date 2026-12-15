import { and, eq, inArray, ne, sql } from "drizzle-orm";
import type { Tx } from "@/db";
import * as schema from "@/db/schema";
import { nextDocumentNumber } from "@/lib/numbering";
import { deliverable } from "@/lib/sales-order";
import { fmtQty } from "@/lib/stock-types";
import { moroccoYear, recordMovement, releaseOrder, reserveOrder, reverseMovement, StockError } from "@/lib/stock-moves";

/** Livraison d'une commande client (SFD 9.4) : le bon sort le stock, par lot ou numéro de série choisi. */
export type DeliveryInput = {
  orderId: number;
  date: string;
  notes: string;
  /** Quantité de chaque ligne de commande livrée avec ce bon. */
  items: { orderLineId: number; quantity: number }[];
  /** Ce qui sort physiquement : une ligne de stock (dépôt, emplacement, lot) par prélèvement. */
  picks: { orderLineId: number; productId: string; balanceId: number; quantity: number }[];
};

const r3 = (n: number) => Math.round(n * 1000) / 1000;
/** Statuts d'une commande où l'on peut livrer. */
export const DELIVERABLE = ["confirmed", "preparing", "partial"];

/** Besoin en stock d'une ligne : un produit simple, les composants d'un kit, rien pour un produit sur mesure. */
export function stockNeeds(
  product: { id: string; isKit: boolean; customMade: boolean },
  comps: { kitId: string; componentId: string; quantity: string }[],
  qty: number,
): { productId: string; qty: number }[] {
  if (product.customMade) return [];
  if (product.isKit) return comps.filter((c) => c.kitId === product.id).map((c) => ({ productId: c.componentId, qty: r3(qty * Number(c.quantity)) }));
  return [{ productId: product.id, qty }];
}

const orderState = (lines: { quantity: string; deliveredQty: string }[]) => {
  const total = lines.reduce((a, l) => a + Number(l.quantity), 0);
  const done = lines.reduce((a, l) => a + Number(l.deliveredQty), 0);
  return done <= 0 ? "confirmed" : done + 1e-9 >= total ? "delivered" : "partial";
};

export async function createDelivery(tx: Tx, me: { id: string; name: string }, input: DeliveryInput) {
  const [order] = await tx.select().from(schema.salesOrder).where(eq(schema.salesOrder.id, input.orderId)).for("update");
  if (!order) throw new Error("Commande introuvable.");
  if (!DELIVERABLE.includes(order.status)) throw new Error("Seule une commande confirmée se livre.");
  if (!deliverable(order.kind, order.customStage)) throw new Error("Implant sur mesure : la livraison n'a lieu qu'après le paiement du solde.");
  const lines = await tx.select().from(schema.salesOrderLine).where(eq(schema.salesOrderLine.orderId, order.id));
  const products = await tx.select().from(schema.product).where(inArray(schema.product.id, lines.map((l) => l.productId)));
  const pById = new Map(products.map((p) => [p.id, p]));
  const comps = await tx.select().from(schema.kitComponent).where(inArray(schema.kitComponent.kitId, products.filter((p) => p.isKit).map((p) => p.id).concat("")));

  const items = input.items.filter((i) => i.quantity > 0);
  if (!items.length) throw new Error("Indiquez au moins une quantité à livrer.");
  const expected = new Map<string, number>(); // "ligne|produit" -> quantité à prélever
  for (const it of items) {
    const l = lines.find((x) => x.id === it.orderLineId);
    if (!l) throw new Error("Ligne de commande inconnue.");
    const p = pById.get(l.productId)!;
    const remaining = r3(Number(l.quantity) - Number(l.deliveredQty));
    if (it.quantity > remaining + 1e-9) throw new Error(`${p.reference} : ${fmtQty(it.quantity)} à livrer, il reste ${fmtQty(remaining)}.`);
    if (p.tracking === "serial" && !Number.isInteger(it.quantity)) throw new Error(`${p.reference} : unités entières uniquement.`);
    for (const n of stockNeeds(p, comps, it.quantity)) expected.set(`${l.id}|${n.productId}`, n.qty);
  }
  const given = new Map<string, number>();
  for (const k of input.picks) {
    if (k.quantity <= 0) continue;
    const key = `${k.orderLineId}|${k.productId}`;
    if (!expected.has(key)) throw new Error("Prélèvement sans rapport avec les lignes livrées.");
    given.set(key, r3((given.get(key) ?? 0) + k.quantity));
  }
  const prodRef = async (id: string) => (await tx.select({ r: schema.product.reference }).from(schema.product).where(eq(schema.product.id, id)))[0]?.r ?? id;
  for (const [key, qty] of expected) {
    if (Math.abs((given.get(key) ?? 0) - qty) > 1e-9) throw new Error(`${await prodRef(key.split("|")[1])} : ${fmtQty(qty)} à prélever, ${fmtQty(given.get(key) ?? 0)} choisi(s).`);
  }

  // Les réservations de ces lignes sont consommées : on les libère, on vérifie les lignes choisies, puis on sort.
  const lineIds = items.map((i) => i.orderLineId);
  await releaseOrder(tx, order.id, lineIds);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Casablanca" }).format(new Date());
  const picks = input.picks.filter((k) => k.quantity > 0);
  const bals = picks.length
    ? await tx
        .select({ b: schema.stockBalance, quarantine: schema.warehouse.quarantine, blocked: schema.stockLot.blocked, expiry: schema.stockLot.expiryDate, lot: schema.stockLot.number })
        .from(schema.stockBalance)
        .innerJoin(schema.warehouse, eq(schema.warehouse.code, schema.stockBalance.warehouse))
        .leftJoin(schema.stockLot, eq(schema.stockLot.id, schema.stockBalance.lotId))
        .where(inArray(schema.stockBalance.id, picks.map((k) => k.balanceId)))
        .for("update", { of: schema.stockBalance })
    : [];
  const balById = new Map(bals.map((x) => [x.b.id, x]));
  const takenFrom = new Map<number, number>();
  for (const k of picks) {
    const x = balById.get(k.balanceId);
    if (!x || x.b.productId !== k.productId) throw new Error("Ligne de stock inconnue.");
    if (x.quarantine) throw new StockError("Un produit en Quarantaine ne se livre pas.");
    if (x.blocked) throw new StockError(`Le lot ${x.lot} est bloqué : livraison impossible.`);
    if (x.expiry && x.expiry <= today) throw new StockError(`Le lot ${x.lot} est expiré : livraison impossible.`);
    const total = r3((takenFrom.get(k.balanceId) ?? 0) + k.quantity);
    takenFrom.set(k.balanceId, total);
    const free = Number(x.b.qty) - Number(x.b.reserved);
    if (total > free + 1e-9) throw new StockError(`${await prodRef(k.productId)}${x.lot ? ` (lot ${x.lot})` : ""} : ${fmtQty(Math.max(free, 0))} disponible(s) ici, ${fmtQty(total)} demandé(s) (le reste est réservé à d'autres commandes).`);
  }

  const number = await nextDocumentNumber(tx, "BL", moroccoYear());
  const [d] = await tx.insert(schema.delivery).values({ number, orderId: order.id, customerId: order.customerId, deliveryDate: input.date, notes: input.notes, createdBy: me.id, createdByName: me.name }).returning();
  for (const it of items) await tx.insert(schema.deliveryItem).values({ deliveryId: d.id, orderLineId: it.orderLineId, quantity: String(it.quantity) });
  for (const k of picks) {
    const x = balById.get(k.balanceId)!;
    const mv = await recordMovement(
      tx,
      me,
      { type: "delivery", productId: k.productId, quantity: k.quantity, lotId: x.b.lotId, fromWarehouse: x.b.warehouse, fromLocation: x.b.location, toWarehouse: null, toLocation: "", unitCost: null, docRef: number, reason: "", comment: "", allowNegative: false },
      true,
    );
    await tx.insert(schema.deliveryPick).values({ deliveryId: d.id, orderLineId: k.orderLineId, productId: k.productId, lotId: x.b.lotId, warehouse: x.b.warehouse, location: x.b.location, quantity: String(k.quantity), movementId: mv.id });
  }
  for (const it of items) await tx.update(schema.salesOrderLine).set({ deliveredQty: sql`${schema.salesOrderLine.deliveredQty} + ${it.quantity}` }).where(eq(schema.salesOrderLine.id, it.orderLineId));
  const after = await tx.select().from(schema.salesOrderLine).where(eq(schema.salesOrderLine.orderId, order.id));
  const status = orderState(after);
  await tx.update(schema.salesOrder).set({ status, updatedAt: new Date() }).where(eq(schema.salesOrder.id, order.id));
  // Le reliquat reste réservé (tant que le stock existe).
  if (status !== "delivered") await reserveOrder(tx, order.id, { lineIds, strict: false });
  return { delivery: d, order, status, picks: picks.length };
}

/** Annulation d'un bon : contre-mouvements du stock, quantités livrées rétablies, commande de nouveau à livrer. */
export async function cancelDelivery(tx: Tx, me: { id: string; name: string }, id: number, reason: string) {
  const [d] = await tx.select().from(schema.delivery).where(eq(schema.delivery.id, id)).for("update");
  if (!d) throw new Error("Bon de livraison introuvable.");
  if (d.status === "cancelled") throw new Error("Ce bon est déjà annulé.");
  if (d.invoiceId) throw new Error("Ce bon est repris par une facture : supprimez le brouillon, ou émettez un avoir si elle est validée.");
  const [ret] = await tx
    .select({ n: schema.customerReturn.number })
    .from(schema.customerReturn)
    .where(and(eq(schema.customerReturn.deliveryId, id), ne(schema.customerReturn.status, "cancelled")));
  if (ret) throw new Error(`Le retour ${ret.n} dépend de ce bon : annulez-le d'abord.`);
  const picks = await tx.select().from(schema.deliveryPick).where(eq(schema.deliveryPick.deliveryId, id));
  const items = await tx.select().from(schema.deliveryItem).where(eq(schema.deliveryItem.deliveryId, id));
  const [order] = await tx.select().from(schema.salesOrder).where(eq(schema.salesOrder.id, d.orderId)).for("update");
  for (const k of picks) {
    if (!k.movementId) continue;
    const [mv] = await tx.select().from(schema.stockMovement).where(eq(schema.stockMovement.id, k.movementId));
    await reverseMovement(tx, mv, me, `Annulation du bon ${d.number} : ${reason}`, false);
  }
  const lineIds = items.map((i) => i.orderLineId);
  for (const it of items) await tx.update(schema.salesOrderLine).set({ deliveredQty: sql`${schema.salesOrderLine.deliveredQty} - ${it.quantity}` }).where(eq(schema.salesOrderLine.id, it.orderLineId));
  await tx.update(schema.delivery).set({ status: "cancelled", cancelledAt: new Date(), cancelReason: reason.slice(0, 500) }).where(eq(schema.delivery.id, id));
  const after = await tx.select().from(schema.salesOrderLine).where(eq(schema.salesOrderLine.orderId, d.orderId));
  const status = order.status === "cancelled" ? "cancelled" : orderState(after);
  await tx.update(schema.salesOrder).set({ status, updatedAt: new Date() }).where(eq(schema.salesOrder.id, d.orderId));
  if (status !== "cancelled") {
    await releaseOrder(tx, d.orderId, lineIds);
    await reserveOrder(tx, d.orderId, { lineIds, strict: false });
  }
  return { delivery: d, status };
}

/** Lignes de stock proposables pour un produit : vendables (hors Quarantaine, lots bloqués ou expirés), avec le libre de chacune. */
export async function pickCandidates(tx: Tx, productIds: string[], orderId: number) {
  if (!productIds.length) return [];
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Casablanca" }).format(new Date());
  const rows = await tx
    .select({ b: schema.stockBalance, wh: schema.warehouse.name, lot: schema.stockLot.number, expiry: schema.stockLot.expiryDate })
    .from(schema.stockBalance)
    .innerJoin(schema.warehouse, eq(schema.warehouse.code, schema.stockBalance.warehouse))
    .leftJoin(schema.stockLot, eq(schema.stockLot.id, schema.stockBalance.lotId))
    .where(
      and(
        inArray(schema.stockBalance.productId, productIds),
        sql`not ${schema.warehouse.quarantine} and ${schema.stockBalance.qty} > 0
          and (${schema.stockLot.id} is null or (not ${schema.stockLot.blocked} and (${schema.stockLot.expiryDate} is null or ${schema.stockLot.expiryDate} > ${today})))`,
      ),
    );
  // Ce que cette commande a déjà réservé sur chaque ligne de stock compte comme libre pour elle.
  const mine = await tx
    .select({ balanceId: schema.stockReservation.balanceId, orderLineId: schema.stockReservation.orderLineId, qty: schema.stockReservation.qty })
    .from(schema.stockReservation)
    .innerJoin(schema.salesOrderLine, eq(schema.salesOrderLine.id, schema.stockReservation.orderLineId))
    .where(eq(schema.salesOrderLine.orderId, orderId));
  return rows
    .map((r) => ({
      balanceId: r.b.id,
      productId: r.b.productId,
      label: `${r.wh}${r.b.location ? ` · ${r.b.location}` : ""}${r.lot ? ` · ${r.lot}` : ""}${r.expiry ? ` (exp. ${r.expiry})` : ""}`,
      expiry: r.expiry,
      qty: Number(r.b.qty),
      free: r3(Number(r.b.qty) - Number(r.b.reserved)),
      mine: mine.filter((m) => m.balanceId === r.b.id).reduce((a, m) => a + Number(m.qty), 0),
    }))
    .map((c) => ({ ...c, available: r3(c.free + c.mine) }))
    .filter((c) => c.available > 0);
}
