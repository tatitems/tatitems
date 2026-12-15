import "server-only";
import { asc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { todayMorocco } from "@/lib/lots";
import { kitAvailable } from "@/lib/stock-types";

/** Disponible vendable par produit : stock physique − réservé, hors Quarantaine, hors lots bloqués ou expirés. */
export async function availableByProduct(productIds: string[]) {
  if (!productIds.length) return new Map<string, number>();
  const rows = await db
    .select({ id: schema.stockBalance.productId, a: sql<string>`coalesce(sum(${schema.stockBalance.qty} - ${schema.stockBalance.reserved}), 0)` })
    .from(schema.stockBalance)
    .innerJoin(schema.warehouse, eq(schema.warehouse.code, schema.stockBalance.warehouse))
    .leftJoin(schema.stockLot, eq(schema.stockLot.id, schema.stockBalance.lotId))
    .where(
      sql`${inArray(schema.stockBalance.productId, productIds)} and not ${schema.warehouse.quarantine}
        and (${schema.stockLot.id} is null or (not ${schema.stockLot.blocked} and (${schema.stockLot.expiryDate} is null or ${schema.stockLot.expiryDate} > ${todayMorocco()})))`,
    )
    .groupBy(schema.stockBalance.productId);
  return new Map(rows.map((r) => [r.id, Number(r.a)]));
}

/** Kits avec leur composition, leur disponible calculé (Q9) et leur coût (somme des coûts moyens). */
export async function loadKits(kitIds?: string[]) {
  const kits = await db
    .select()
    .from(schema.product)
    .where(kitIds ? inArray(schema.product.id, kitIds.length ? kitIds : [""]) : eq(schema.product.isKit, true))
    .orderBy(asc(schema.product.reference));
  if (!kits.length) return [];
  const comps = await db
    .select({
      kitId: schema.kitComponent.kitId,
      componentId: schema.kitComponent.componentId,
      quantity: schema.kitComponent.quantity,
      ref: schema.product.reference,
      designation: schema.product.designation,
      unit: schema.product.unitCode,
      avgCost: schema.product.avgCost,
    })
    .from(schema.kitComponent)
    .innerJoin(schema.product, eq(schema.product.id, schema.kitComponent.componentId))
    .where(inArray(schema.kitComponent.kitId, kits.map((k) => k.id)))
    .orderBy(asc(schema.product.reference));
  const avail = await availableByProduct([...new Set(comps.map((c) => c.componentId))]);
  return kits.map((k) => {
    const items = comps
      .filter((c) => c.kitId === k.id)
      .map((c) => ({ ...c, perKit: Number(c.quantity), available: avail.get(c.componentId) ?? 0 }));
    const costKnown = items.every((c) => c.avgCost != null);
    return {
      ...k,
      items,
      available: kitAvailable(items),
      cost: items.length && costKnown ? items.reduce((s, c) => s + c.perKit * Number(c.avgCost), 0) : null,
    };
  });
}
