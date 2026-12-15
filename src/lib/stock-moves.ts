import "server-only";
import { and, eq, sql, sum } from "drizzle-orm";
import type { Tx } from "@/db";
import * as schema from "@/db/schema";
import { nextDocumentNumber } from "@/lib/numbering";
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

/** Quantité totale possédée (tous dépôts, transit compris) : base du coût moyen pondéré. */
async function ownedQty(tx: Tx, productId: string) {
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
