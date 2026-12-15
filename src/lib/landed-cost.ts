import { and, eq, inArray } from "drizzle-orm";
import type { Tx } from "@/db";
import * as schema from "@/db/schema";
import { ownedQty, StockError } from "@/lib/stock-moves";
import { IMPORT_STATUS, COST_CATEGORIES, type AllocationMethod } from "@/lib/landed-cost-types";

export { IMPORT_STATUS, COST_CATEGORIES };

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const r4 = (n: number) => Math.round(n * 10000) / 10000;

/**
 * Répartit `total` au prorata de la valeur (règle par défaut) ou de la quantité.
 * Les arrondis au centime sont corrigés sur la plus grosse ligne : la somme des parts vaut exactement le total.
 */
export function allocate(lines: { key: number; quantity: number; value: number }[], total: number, method: AllocationMethod) {
  const basis = (l: { quantity: number; value: number }) => (method === "quantity" ? l.quantity : l.value);
  const sumBasis = lines.reduce((s, l) => s + basis(l), 0);
  const out = new Map<number, number>();
  if (!lines.length || sumBasis <= 0) return out;
  for (const l of lines) out.set(l.key, r2((total * basis(l)) / sumBasis));
  const diff = r2(total - [...out.values()].reduce((s, v) => s + v, 0));
  if (diff) {
    const big = lines.reduce((a, b) => (basis(b) > basis(a) ? b : a));
    out.set(big.key, r2(out.get(big.key)! + diff));
  }
  return out;
}

/** Calcul de la répartition d'un dossier, sans rien écrire : sert à l'aperçu et à la clôture. */
export async function allocationPreview(tx: Tx, fileId: number) {
  const [file] = await tx.select().from(schema.importFile).where(eq(schema.importFile.id, fileId));
  if (!file) throw new StockError("Dossier introuvable.");
  const links = await tx.select().from(schema.importFileOrder).where(eq(schema.importFileOrder.fileId, fileId));
  const orderIds = links.map((l) => l.orderId);
  const orders = orderIds.length ? await tx.select().from(schema.purchaseOrder).where(inArray(schema.purchaseOrder.id, orderIds)) : [];
  const lines = orderIds.length
    ? await tx
        .select({ l: schema.purchaseOrderLine, ref: schema.product.reference, avgCost: schema.product.avgCost })
        .from(schema.purchaseOrderLine)
        .innerJoin(schema.product, eq(schema.product.id, schema.purchaseOrderLine.productId))
        .where(inArray(schema.purchaseOrderLine.orderId, orderIds))
        .orderBy(schema.purchaseOrderLine.orderId, schema.purchaseOrderLine.position)
    : [];
  const received = orderIds.length
    ? await tx
        .select({ orderLineId: schema.purchaseReceiptLine.orderLineId, quantity: schema.purchaseReceiptLine.quantity, unitCostMad: schema.purchaseReceiptLine.unitCostMad })
        .from(schema.purchaseReceiptLine)
        .innerJoin(schema.purchaseReceipt, eq(schema.purchaseReceipt.id, schema.purchaseReceiptLine.receiptId))
        .where(and(inArray(schema.purchaseReceipt.orderId, orderIds), eq(schema.purchaseReceipt.status, "validated")))
    : [];
  const costs = await tx.select().from(schema.importCost).where(eq(schema.importCost.fileId, fileId));
  const total = r2(costs.reduce((s, c) => s + Number(c.amountMad), 0));

  const base = new Map<number, { quantity: number; value: number }>();
  for (const r of received) {
    const b = base.get(r.orderLineId) ?? { quantity: 0, value: 0 };
    b.quantity += Number(r.quantity);
    b.value += Number(r.quantity) * Number(r.unitCostMad);
    base.set(r.orderLineId, b);
  }
  const items = lines
    .map(({ l, ref }) => ({ l, ref, ...(base.get(l.id) ?? { quantity: 0, value: 0 }) }))
    .filter((x) => x.quantity > 0);
  const shares = allocate(
    items.map((x) => ({ key: x.l.id, quantity: x.quantity, value: x.value })),
    total,
    file.method === "quantity" ? "quantity" : "value",
  );
  const number = new Map(orders.map((o) => [o.id, o.number]));
  const rows = items.map((x) => {
    const share = shares.get(x.l.id) ?? 0;
    const unitBase = x.value / x.quantity;
    const unitExtra = r4(share / x.quantity);
    return {
      orderLineId: x.l.id,
      orderNumber: number.get(x.l.orderId) ?? "",
      productId: x.l.productId,
      ref: x.ref,
      designation: x.l.designation,
      quantity: x.quantity,
      baseValue: r2(x.value),
      share,
      unitBase: r4(unitBase),
      unitExtra,
      landedUnitCost: r4(unitBase + unitExtra),
    };
  });

  const problems: string[] = [];
  if (!orders.length) problems.push("Rattachez au moins une commande au dossier.");
  for (const o of orders) if (o.status !== "received") problems.push(`La commande ${o.number} n'est pas entièrement réceptionnée.`);
  if (!costs.length) problems.push("Saisissez au moins une facture de frais.");
  if (orders.length && !rows.length) problems.push("Aucune quantité reçue sur les commandes du dossier.");
  return { file, orders, costs, total, rows, problems };
}

type Me = { id: string; name: string };

/**
 * Clôture : fige la répartition, met à jour le prix d'achat (dernier coût d'acquisition, frais inclus) et
 * recalcule le coût moyen du stock restant. Si une partie des unités du dossier est déjà sortie, seule la part
 * des frais correspondant aux unités encore en stock augmente la valeur du stock.
 */
export async function closeImportFile(tx: Tx, me: Me, fileId: number) {
  const [locked] = await tx.select().from(schema.importFile).where(eq(schema.importFile.id, fileId)).for("update");
  if (!locked) throw new StockError("Dossier introuvable.");
  if (locked.status !== "open") throw new StockError("Ce dossier est déjà clôturé.");
  const pv = await allocationPreview(tx, fileId);
  if (pv.problems.length) throw new StockError(pv.problems[0]);

  const changes: { ref: string; before: number | null; after: number | null }[] = [];
  const byProduct = new Map<string, typeof pv.rows>();
  for (const r of pv.rows) byProduct.set(r.productId, [...(byProduct.get(r.productId) ?? []), r]);
  for (const [productId, rows] of byProduct) {
    const [p] = await tx.select().from(schema.product).where(eq(schema.product.id, productId)).for("update");
    const owned = await ownedQty(tx, productId);
    const fileQty = rows.reduce((s, r) => s + r.quantity, 0);
    const remaining = Math.max(0, Math.min(owned, fileQty));
    const avg = p.avgCost == null ? null : Number(p.avgCost);
    let increase = 0;
    for (const r of rows) {
      const inc = r2((r.share * remaining) / fileQty);
      increase += inc;
      await tx.insert(schema.importAllocation).values({
        fileId,
        orderLineId: r.orderLineId,
        productId,
        quantity: String(r.quantity),
        baseValue: String(r.baseValue),
        share: String(r.share),
        unitExtra: String(r.unitExtra),
        landedUnitCost: String(r.landedUnitCost),
        stockIncrease: String(inc),
        prevPurchasePrice: p.purchasePrice,
      });
    }
    const newAvg = owned > 0 && avg != null ? r4((owned * avg + increase) / owned) : avg;
    await tx
      .update(schema.product)
      .set({ avgCost: newAvg == null ? null : String(newAvg), purchasePrice: String(rows[rows.length - 1].landedUnitCost), updatedAt: new Date() })
      .where(eq(schema.product.id, productId));
    changes.push({ ref: rows[0].ref, before: avg, after: newAvg });
  }
  await tx.update(schema.importFile).set({ status: "closed", closedAt: new Date(), closedByName: me.name }).where(eq(schema.importFile.id, fileId));
  return { file: locked, total: pv.total, changes };
}

/** Réouverture (frais oubliés ou erronés) : retire du coût moyen la hausse appliquée et rend l'ancien prix d'achat. */
export async function reopenImportFile(tx: Tx, fileId: number) {
  const [file] = await tx.select().from(schema.importFile).where(eq(schema.importFile.id, fileId)).for("update");
  if (!file) throw new StockError("Dossier introuvable.");
  if (file.status !== "closed") throw new StockError("Seul un dossier clôturé se rouvre.");
  const allocs = await tx.select().from(schema.importAllocation).where(eq(schema.importAllocation.fileId, fileId)).orderBy(schema.importAllocation.id);
  const byProduct = new Map<string, typeof allocs>();
  for (const a of allocs) byProduct.set(a.productId, [...(byProduct.get(a.productId) ?? []), a]);
  for (const [productId, rows] of byProduct) {
    const [p] = await tx.select().from(schema.product).where(eq(schema.product.id, productId)).for("update");
    const owned = await ownedQty(tx, productId);
    const increase = rows.reduce((s, r) => s + Number(r.stockIncrease), 0);
    const avg = p.avgCost == null ? null : Number(p.avgCost);
    const newAvg = owned > 0 && avg != null ? Math.max(0, r4((owned * avg - increase) / owned)) : avg;
    await tx
      .update(schema.product)
      .set({ avgCost: newAvg == null ? null : String(newAvg), purchasePrice: rows[0].prevPurchasePrice, updatedAt: new Date() })
      .where(eq(schema.product.id, productId));
  }
  await tx.delete(schema.importAllocation).where(eq(schema.importAllocation.fileId, fileId));
  await tx.update(schema.importFile).set({ status: "open", closedAt: null, closedByName: null }).where(eq(schema.importFile.id, fileId));
  return file;
}
