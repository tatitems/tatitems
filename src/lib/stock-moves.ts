import "server-only";
import { and, eq, inArray, isNull, sql, sum } from "drizzle-orm";
import type { Tx } from "@/db";
import * as schema from "@/db/schema";
import { nextDocumentNumber } from "@/lib/numbering";
import { planReservation } from "@/lib/sales-order";
import { fmtQty, MOVEMENT_TYPES, weightedAverage, type MovementType } from "@/lib/stock-types";

/**
 * Moteur du stock : SEUL endroit qui modifie stock_balance (SFD 5.3, « aucune quantité
 * n'est modifiée sans mouvement traçable »). Toutes les fonctions s'exécutent dans la
 * transaction de l'action appelante.
 */
export type { Tx };
type Movement = typeof schema.stockMovement.$inferSelect;

export class StockError extends Error {}

/** Année comptable au Maroc (le serveur tourne en UTC). */
export function moroccoYear(d = new Date()) {
  return Number(new Intl.DateTimeFormat("en", { timeZone: "Africa/Casablanca", year: "numeric" }).format(d));
}

export const movementNumber = (tx: Tx) => nextDocumentNumber(tx, "MVT", moroccoYear());

async function addToBalance(
  tx: Tx,
  k: { productId: string; warehouse: string; location: string; lotId: number | null },
  delta: number,
  allowNegative: boolean,
) {
  const [row] = await tx
    .insert(schema.stockBalance)
    .values({ ...k, qty: String(delta) })
    .onConflictDoUpdate({
      target: [schema.stockBalance.productId, schema.stockBalance.warehouse, schema.stockBalance.location, schema.stockBalance.lotId],
      set: { qty: sql`${schema.stockBalance.qty} + excluded.qty`, updatedAt: new Date() },
    })
    .returning({ qty: schema.stockBalance.qty });
  const qty = Number(row.qty);
  if (qty < 0 && !allowNegative) {
    const [w] = await tx.select({ name: schema.warehouse.name }).from(schema.warehouse).where(eq(schema.warehouse.code, k.warehouse));
    throw new StockError(
      `Stock insuffisant (${w?.name ?? k.warehouse}${k.location ? `, ${k.location}` : ""}) : il manquerait ${fmtQty(-qty)}. ` +
        "Le stock ne peut pas devenir négatif sans l'autorisation d'un administrateur.",
    );
  }
  if (k.lotId) {
    const [lot] = await tx.select().from(schema.stockLot).where(eq(schema.stockLot.id, k.lotId));
    if (lot?.kind === "serial") {
      const [t] = await tx.select({ q: sum(schema.stockBalance.qty) }).from(schema.stockBalance).where(eq(schema.stockBalance.lotId, k.lotId));
      if (Number(t.q) > 1) throw new StockError(`Le numéro de série ${lot.number} est déjà en stock.`);
    }
  }
  return qty;
}

/**
 * Pendant un inventaire, les mouvements du dépôt sont bloqués (SFD 6) : le comptage porte sur un stock figé.
 * Seuls les écarts d'inventaire eux-mêmes passent.
 */
async function assertNoInventory(tx: Tx, warehouses: (string | null)[], type: string) {
  if (type === "inventory_in" || type === "inventory_out") return;
  for (const w of warehouses) {
    if (!w) continue;
    const [inv] = await tx
      .select({ number: schema.inventory.number, name: schema.warehouse.name })
      .from(schema.inventory)
      .innerJoin(schema.warehouse, eq(schema.warehouse.code, schema.inventory.warehouse))
      .where(and(eq(schema.inventory.warehouse, w), eq(schema.inventory.status, "counting")));
    if (inv) throw new StockError(`Inventaire ${inv.number} en cours dans le dépôt « ${inv.name} » : ses mouvements sont bloqués jusqu'à sa validation ou son annulation.`);
  }
}

/** Quantité totale possédée (tous dépôts, transit compris) : base du coût moyen pondéré. */
export async function ownedQty(tx: Tx, productId: string) {
  const [b] = await tx.select({ q: sum(schema.stockBalance.qty) }).from(schema.stockBalance).where(eq(schema.stockBalance.productId, productId));
  const [t] = await tx
    .select({ q: sum(schema.stockMovement.quantity) })
    .from(schema.stockMovement)
    .where(and(eq(schema.stockMovement.productId, productId), eq(schema.stockMovement.status, "in_transit")));
  return Number(b.q ?? 0) + Number(t.q ?? 0);
}

/**
 * Applique l'effet d'un mouvement sur les quantités et le coût moyen, puis fixe son statut.
 * Transfert entre dépôts : la sortie se fait à l'envoi (statut in_transit), l'entrée à la réception.
 */
export async function applyMovement(tx: Tx, mv: Movement, by: { id: string; name: string } | null) {
  await assertNoInventory(tx, [mv.fromWarehouse, mv.type === "transfer_wh" ? null : mv.toWarehouse], mv.type);
  const q = Number(mv.quantity);
  // Verrou sur le produit : deux mouvements simultanés du même produit passent l'un après l'autre.
  const [p] = await tx.select().from(schema.product).where(eq(schema.product.id, mv.productId)).for("update");
  const avg = p.avgCost == null ? null : Number(p.avgCost);
  const owned = await ownedQty(tx, mv.productId);

  const entry = !mv.fromWarehouse && mv.toWarehouse;
  const exit = mv.fromWarehouse && !mv.toWarehouse;
  const given = mv.unitCost == null ? null : Number(mv.unitCost);
  const cost = entry || exit ? (given ?? avg) : avg;
  const newAvg = entry ? weightedAverage(owned, avg, q, cost) : exit ? weightedAverage(owned, avg, -q, cost) : avg;

  if (mv.fromWarehouse) {
    await addToBalance(tx, { productId: mv.productId, warehouse: mv.fromWarehouse, location: mv.fromLocation, lotId: mv.lotId }, -q, mv.allowNegative);
  }
  const transit = mv.type === "transfer_wh";
  if (mv.toWarehouse && !transit) {
    await addToBalance(tx, { productId: mv.productId, warehouse: mv.toWarehouse, location: mv.toLocation, lotId: mv.lotId }, q, mv.allowNegative);
  }
  if (newAvg !== avg) await tx.update(schema.product).set({ avgCost: newAvg == null ? null : String(newAvg) }).where(eq(schema.product.id, p.id));

  const [done] = await tx
    .update(schema.stockMovement)
    .set({
      status: transit ? "in_transit" : "validated",
      unitCost: cost == null ? null : String(cost),
      ...(by && { approvedBy: by.id, approvedByName: by.name, approvedAt: new Date() }),
      ...(!transit && mv.toWarehouse && { receivedAt: new Date() }),
    })
    .where(eq(schema.stockMovement.id, mv.id))
    .returning();
  return done;
}

/** Réception d'un transfert entre dépôts. */
export async function receiveTransfer(tx: Tx, mv: Movement) {
  if (mv.status !== "in_transit" || !mv.toWarehouse) throw new StockError("Ce mouvement n'est pas en transit.");
  await assertNoInventory(tx, [mv.toWarehouse], mv.type);
  await addToBalance(tx, { productId: mv.productId, warehouse: mv.toWarehouse, location: mv.toLocation, lotId: mv.lotId }, Number(mv.quantity), false);
  const [done] = await tx.update(schema.stockMovement).set({ status: "validated", receivedAt: new Date() }).where(eq(schema.stockMovement.id, mv.id)).returning();
  return done;
}

/** Contre-mouvement (SFD 6) : inverse exactement un mouvement validé, au même coût. */
export async function reverseMovement(tx: Tx, mv: Movement, me: { id: string; name: string }, reason: string, allowNegative: boolean) {
  if (mv.status !== "validated") throw new StockError("Seul un mouvement validé (et reçu, pour un transfert) peut être annulé.");
  if (mv.reversedBy) throw new StockError("Ce mouvement a déjà été annulé.");
  if (mv.type === "reversal") throw new StockError("Un contre-mouvement ne s'annule pas : saisissez un nouveau mouvement.");
  const [row] = await tx
    .insert(schema.stockMovement)
    .values({
      number: await movementNumber(tx),
      type: "reversal" satisfies MovementType,
      status: "pending",
      productId: mv.productId,
      lotId: mv.lotId,
      quantity: mv.quantity,
      fromWarehouse: mv.toWarehouse,
      fromLocation: mv.toLocation,
      toWarehouse: mv.fromWarehouse,
      toLocation: mv.fromLocation,
      unitCost: mv.unitCost,
      docRef: mv.number,
      reason,
      allowNegative,
      reversalOf: mv.id,
      createdBy: me.id,
      createdByName: me.name,
    })
    .returning();
  const done = await applyMovement(tx, row, me);
  await tx.update(schema.stockMovement).set({ reversedBy: done.id }).where(eq(schema.stockMovement.id, mv.id));
  return done;
}

export const needsApproval = (t: MovementType) => Boolean((MOVEMENT_TYPES[t] as { approval?: boolean }).approval);

export type MovementInput = {
  type: MovementType;
  productId: string;
  quantity: number;
  lotId: number | null;
  fromWarehouse: string | null;
  fromLocation: string;
  toWarehouse: string | null;
  toLocation: string;
  unitCost: number | null;
  docRef: string;
  reason: string;
  comment: string;
  allowNegative: boolean;
};

/**
 * Enregistre un mouvement. Les types soumis à validation restent « à valider » (sans effet sur le stock)
 * si leur auteur n'a pas lui-même le droit de valider (SFD 6, règles).
 */
export async function recordMovement(tx: Tx, me: { id: string; name: string }, m: MovementInput, canApprove: boolean) {
  const [row] = await tx
    .insert(schema.stockMovement)
    .values({
      number: await movementNumber(tx),
      type: m.type,
      status: "pending",
      productId: m.productId,
      lotId: m.lotId,
      quantity: String(m.quantity),
      fromWarehouse: m.fromWarehouse,
      fromLocation: m.fromLocation,
      toWarehouse: m.toWarehouse,
      toLocation: m.toLocation,
      unitCost: m.unitCost == null ? null : String(m.unitCost),
      docRef: m.docRef,
      reason: m.reason,
      comment: m.comment,
      allowNegative: m.allowNegative,
      createdBy: me.id,
      createdByName: me.name,
    })
    .returning();
  if (needsApproval(m.type) && !canApprove) return row;
  return applyMovement(tx, row, needsApproval(m.type) ? me : null);
}

/** Trouve ou crée le lot (ou numéro de série) d'une entrée en stock. */
export async function lotForEntry(
  tx: Tx,
  p: { id: string; tracking: string; expiryManaged: boolean },
  number: string,
  dates: { expiryDate: string | null; mfgDate: string | null },
) {
  const [existing] = await tx
    .select()
    .from(schema.stockLot)
    .where(and(eq(schema.stockLot.productId, p.id), eq(schema.stockLot.number, number)));
  if (existing) {
    if (dates.expiryDate && existing.expiryDate && dates.expiryDate !== existing.expiryDate) {
      throw new StockError(`Le lot ${number} existe déjà avec une autre date d'expiration (${existing.expiryDate}).`);
    }
    if (dates.expiryDate && !existing.expiryDate) await tx.update(schema.stockLot).set({ expiryDate: dates.expiryDate }).where(eq(schema.stockLot.id, existing.id));
    return existing.id;
  }
  if (p.expiryManaged && !dates.expiryDate) throw new StockError("Date d'expiration obligatoire pour ce produit.");
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Casablanca" }).format(new Date());
  const [lot] = await tx
    .insert(schema.stockLot)
    .values({ productId: p.id, number, kind: p.tracking === "serial" ? "serial" : "lot", expiryDate: dates.expiryDate, mfgDate: dates.mfgDate, receivedDate: today })
    .returning();
  return lot.id;
}

/**
 * Validation d'un inventaire : chaque écart entre le compté et le stock du système devient un mouvement
 * « écart d'inventaire » (+ ou −), validé par le responsable qui clôt l'inventaire.
 */
export async function closeInventory(tx: Tx, inventoryId: number, me: { id: string; name: string }) {
  const [inv] = await tx.select().from(schema.inventory).where(eq(schema.inventory.id, inventoryId)).for("update");
  if (!inv) throw new StockError("Inventaire introuvable.");
  if (inv.status !== "counting") throw new StockError("Cet inventaire est déjà clos.");
  const lines = await tx.select().from(schema.inventoryLine).where(eq(schema.inventoryLine.inventoryId, inventoryId));
  const missing = lines.filter((l) => l.counted == null).length;
  if (missing) throw new StockError(`${missing} ligne(s) pas encore comptée(s). Saisissez 0 pour un article absent.`);

  const moves: Movement[] = [];
  for (const l of lines) {
    const [b] = await tx
      .select({ qty: schema.stockBalance.qty })
      .from(schema.stockBalance)
      .where(
        and(
          eq(schema.stockBalance.productId, l.productId),
          eq(schema.stockBalance.warehouse, inv.warehouse),
          eq(schema.stockBalance.location, l.location),
          l.lotId == null ? isNull(schema.stockBalance.lotId) : eq(schema.stockBalance.lotId, l.lotId),
        ),
      );
    const diff = Math.round((Number(l.counted) - Number(b?.qty ?? 0)) * 1000) / 1000;
    if (diff === 0) continue;
    const gain = diff > 0;
    moves.push(
      await recordMovement(
        tx,
        me,
        {
          type: gain ? "inventory_in" : "inventory_out",
          productId: l.productId,
          quantity: Math.abs(diff),
          lotId: l.lotId,
          fromWarehouse: gain ? null : inv.warehouse,
          fromLocation: gain ? "" : l.location,
          toWarehouse: gain ? inv.warehouse : null,
          toLocation: gain ? l.location : "",
          unitCost: null,
          docRef: inv.number,
          reason: "Écart constaté à l'inventaire",
          comment: "",
          allowNegative: false,
        },
        true,
      ),
    );
  }
  await tx.update(schema.inventory).set({ status: "validated", closedAt: new Date(), closedByName: me.name }).where(eq(schema.inventory.id, inventoryId));
  return moves;
}

/** Lancement d'un inventaire : photo du stock du dépôt, une ligne par produit, emplacement et lot. */
export async function startInventory(tx: Tx, me: { id: string; name: string }, warehouse: string, note: string) {
  const [open] = await tx
    .select({ number: schema.inventory.number })
    .from(schema.inventory)
    .where(and(eq(schema.inventory.warehouse, warehouse), eq(schema.inventory.status, "counting")));
  if (open) throw new StockError(`L'inventaire ${open.number} est déjà en cours dans ce dépôt.`);
  const [inv] = await tx
    .insert(schema.inventory)
    .values({ number: await nextDocumentNumber(tx, "INV", moroccoYear()), warehouse, status: "counting", note, startedBy: me.id, startedByName: me.name })
    .returning();
  const balances = await tx
    .select()
    .from(schema.stockBalance)
    .where(and(eq(schema.stockBalance.warehouse, warehouse), sql`${schema.stockBalance.qty} <> 0`));
  if (balances.length) {
    await tx.insert(schema.inventoryLine).values(
      balances.map((b) => ({ inventoryId: inv.id, productId: b.productId, location: b.location, lotId: b.lotId, expected: b.qty })),
    );
  }
  return inv;
}

/**
 * Réserve le stock d'une commande client (SFD 9.3) : chaque produit, kits décomposés en composants, sur des lignes
 * de stock vendables (hors Quarantaine, lots bloqués ou expirés), péremption la plus proche d'abord.
 * Les produits sur mesure n'ont pas de stock. Lève une StockError listant les manques.
 */
export async function reserveOrder(tx: Tx, orderId: number, opts: { lineIds?: number[]; strict?: boolean } = {}) {
  const strict = opts.strict ?? true;
  const all = await tx.select().from(schema.salesOrderLine).where(eq(schema.salesOrderLine.orderId, orderId));
  const lines = opts.lineIds ? all.filter((l) => opts.lineIds!.includes(l.id)) : all;
  const products = await tx.select().from(schema.product).where(inArray(schema.product.id, lines.map((l) => l.productId)));
  const byId = new Map(products.map((p) => [p.id, p]));
  const comps = await tx.select().from(schema.kitComponent).where(inArray(schema.kitComponent.kitId, products.filter((p) => p.isKit).map((p) => p.id).concat("")));
  const need: { lineId: number; productId: string; qty: number }[] = [];
  for (const l of lines) {
    const p = byId.get(l.productId)!;
    const q = Number(l.quantity) - Number(l.deliveredQty);
    if (p.customMade || q <= 0) continue;
    if (p.isKit) for (const c of comps.filter((k) => k.kitId === p.id)) need.push({ lineId: l.id, productId: c.componentId, qty: q * Number(c.quantity) });
    else need.push({ lineId: l.id, productId: p.id, qty: q });
  }
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Casablanca" }).format(new Date());
  const refs = new Map((await tx.select().from(schema.product).where(inArray(schema.product.id, need.map((n) => n.productId).concat("")))).map((p) => [p.id, p.reference]));
  const shortages: string[] = [];
  for (const n of need) {
    const rows = await tx
      .select({ id: schema.stockBalance.id, qty: schema.stockBalance.qty, reserved: schema.stockBalance.reserved, expiry: schema.stockLot.expiryDate })
      .from(schema.stockBalance)
      .innerJoin(schema.warehouse, eq(schema.warehouse.code, schema.stockBalance.warehouse))
      .leftJoin(schema.stockLot, eq(schema.stockLot.id, schema.stockBalance.lotId))
      .where(
        sql`${schema.stockBalance.productId} = ${n.productId} and not ${schema.warehouse.quarantine}
          and (${schema.stockLot.id} is null or (not ${schema.stockLot.blocked} and (${schema.stockLot.expiryDate} is null or ${schema.stockLot.expiryDate} > ${today})))`,
      )
      .for("update", { of: schema.stockBalance });
    const plan = planReservation(rows.map((r) => ({ id: r.id, free: Number(r.qty) - Number(r.reserved), expiry: r.expiry })), n.qty);
    // Hors réservation stricte (reliquat d'une livraison partielle), on réserve ce qui existe sans bloquer.
    if (plan.missing > 0 && strict) {
      shortages.push(`${refs.get(n.productId)} : il manque ${fmtQty(plan.missing)}`);
      continue;
    }
    if (plan.missing > 0 && strict) continue;
    for (const a of plan.allocations) {
      await tx.update(schema.stockBalance).set({ reserved: sql`${schema.stockBalance.reserved} + ${a.qty}`, updatedAt: new Date() }).where(eq(schema.stockBalance.id, a.balanceId));
      await tx.insert(schema.stockReservation).values({ orderLineId: n.lineId, productId: n.productId, balanceId: a.balanceId, qty: String(a.qty) });
    }
  }
  if (shortages.length) throw new StockError(`Stock disponible insuffisant (${shortages.join(" ; ")}).`);
}

/** Libère les réservations d'une commande, ou de certaines de ses lignes (annulation, livraison). */
export async function releaseOrder(tx: Tx, orderId: number, only?: number[]) {
  const lineIds = (await tx.select({ id: schema.salesOrderLine.id }).from(schema.salesOrderLine).where(eq(schema.salesOrderLine.orderId, orderId))).map((l) => l.id).filter((id) => !only || only.includes(id));
  if (!lineIds.length) return;
  const rows = await tx.select().from(schema.stockReservation).where(inArray(schema.stockReservation.orderLineId, lineIds));
  for (const r of rows) await tx.update(schema.stockBalance).set({ reserved: sql`${schema.stockBalance.reserved} - ${r.qty}`, updatedAt: new Date() }).where(eq(schema.stockBalance.id, r.balanceId));
  await tx.delete(schema.stockReservation).where(inArray(schema.stockReservation.orderLineId, lineIds));
}
