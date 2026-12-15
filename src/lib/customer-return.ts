import { and, eq, inArray, ne } from "drizzle-orm";
import type { Tx } from "@/db";
import * as schema from "@/db/schema";
import { nextDocumentNumber } from "@/lib/numbering";
import { fmtQty } from "@/lib/stock-types";
import { moroccoYear, recordMovement, reverseMovement } from "@/lib/stock-moves";

/** Retour client (SFD 9.6) : entrée en Quarantaine, référencée au bon de livraison d'origine et au lot. */
export const RETURN_STATUS = {
  received: { label: "En Quarantaine, à examiner", tone: "badge-accent" },
  accepted: { label: "Accepté : avoir à émettre", tone: "badge-ok" },
  refused: { label: "Refusé", tone: "" },
  cancelled: { label: "Annulé", tone: "" },
} as const;
export type ReturnStatus = keyof typeof RETURN_STATUS;

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Quantité de chaque prélèvement déjà reprise par un retour non annulé. */
export async function returnedByPick(tx: Tx, deliveryId: number) {
  const rows = await tx
    .select({ pickId: schema.customerReturnLine.pickId, q: schema.customerReturnLine.quantity })
    .from(schema.customerReturnLine)
    .innerJoin(schema.customerReturn, eq(schema.customerReturn.id, schema.customerReturnLine.returnId))
    .where(and(eq(schema.customerReturn.deliveryId, deliveryId), ne(schema.customerReturn.status, "cancelled")));
  const m = new Map<number, number>();
  for (const r of rows) m.set(r.pickId, r3((m.get(r.pickId) ?? 0) + Number(r.q)));
  return m;
}

export type ReturnInput = { deliveryId: number; date: string; reason: string; notes: string; lines: { pickId: number; quantity: number }[] };

export async function createReturn(tx: Tx, me: { id: string; name: string }, input: ReturnInput) {
  const [d] = await tx.select().from(schema.delivery).where(eq(schema.delivery.id, input.deliveryId)).for("update");
  if (!d) throw new Error("Bon de livraison introuvable.");
  if (d.status !== "delivered") throw new Error("Ce bon est annulé : aucun retour possible.");
  const [quar] = await tx.select().from(schema.warehouse).where(and(eq(schema.warehouse.quarantine, true), eq(schema.warehouse.active, true)));
  if (!quar) throw new Error("Aucun dépôt de Quarantaine actif : créez-le dans Paramètres avant d'enregistrer un retour.");
  const lines = input.lines.filter((l) => l.quantity > 0);
  if (!lines.length) throw new Error("Indiquez au moins une quantité retournée.");
  const picks = await tx.select().from(schema.deliveryPick).where(inArray(schema.deliveryPick.id, lines.map((l) => l.pickId)));
  const byId = new Map(picks.filter((p) => p.deliveryId === d.id).map((p) => [p.id, p]));
  const done = await returnedByPick(tx, d.id);
  const refs = new Map((await tx.select().from(schema.product).where(inArray(schema.product.id, picks.map((p) => p.productId)))).map((p) => [p.id, p]));
  const seen = new Set<number>();
  for (const l of lines) {
    const p = byId.get(l.pickId);
    if (!p) throw new Error("Ligne de livraison inconnue pour ce bon.");
    if (seen.has(l.pickId)) throw new Error("Une même ligne ne peut figurer qu'une fois.");
    seen.add(l.pickId);
    const prod = refs.get(p.productId)!;
    const left = r3(Number(p.quantity) - (done.get(p.id) ?? 0));
    if (l.quantity > left + 1e-9) throw new Error(`${prod.reference} : ${fmtQty(l.quantity)} retourné(s), ${fmtQty(left)} seulement restent retournables sur ce bon.`);
    if (prod.tracking === "serial" && !Number.isInteger(l.quantity)) throw new Error(`${prod.reference} : unités entières uniquement.`);
  }
  const number = await nextDocumentNumber(tx, "RET", moroccoYear());
  const [r] = await tx.insert(schema.customerReturn).values({ number, deliveryId: d.id, customerId: d.customerId, returnDate: input.date, reason: input.reason, notes: input.notes, createdBy: me.id, createdByName: me.name }).returning();
  for (const l of lines) {
    const p = byId.get(l.pickId)!;
    const mv = await recordMovement(
      tx,
      me,
      { type: "customer_return", productId: p.productId, quantity: l.quantity, lotId: p.lotId, fromWarehouse: null, fromLocation: "", toWarehouse: quar.code, toLocation: "", unitCost: null, docRef: number, reason: `Retour du bon ${d.number}`, comment: input.reason, allowNegative: false },
      true,
    );
    await tx.insert(schema.customerReturnLine).values({ returnId: r.id, pickId: p.id, productId: p.productId, lotId: p.lotId, quantity: String(l.quantity), movementId: mv.id });
  }
  return { ret: r, delivery: d, warehouse: quar };
}

/** Annulation d'un retour encore à examiner : le stock quitte la Quarantaine par contre-mouvement. */
export async function cancelReturn(tx: Tx, me: { id: string; name: string }, id: number, reason: string) {
  const [r] = await tx.select().from(schema.customerReturn).where(eq(schema.customerReturn.id, id)).for("update");
  if (!r) throw new Error("Retour introuvable.");
  if (r.status !== "received") throw new Error("Seul un retour encore à examiner s'annule.");
  const lines = await tx.select().from(schema.customerReturnLine).where(eq(schema.customerReturnLine.returnId, id));
  for (const l of lines) {
    if (!l.movementId) continue;
    const [mv] = await tx.select().from(schema.stockMovement).where(eq(schema.stockMovement.id, l.movementId));
    await reverseMovement(tx, mv, me, `Annulation du retour ${r.number} : ${reason}`, false);
  }
  await tx.update(schema.customerReturn).set({ status: "cancelled", decidedByName: me.name, decidedAt: new Date(), decisionNote: reason.slice(0, 500) }).where(eq(schema.customerReturn.id, id));
  return r;
}

/** Décision de la direction : accepté (un avoir sera émis en phase 5) ou refusé. Le stock reste en Quarantaine, à traiter depuis la page Quarantaine. */
export async function decideReturn(tx: Tx, me: { id: string; name: string }, id: number, accept: boolean, note: string) {
  const [r] = await tx.select().from(schema.customerReturn).where(eq(schema.customerReturn.id, id)).for("update");
  if (!r) throw new Error("Retour introuvable.");
  if (r.status !== "received") throw new Error("Ce retour est déjà traité.");
  await tx.update(schema.customerReturn).set({ status: accept ? "accepted" : "refused", decidedByName: me.name, decidedAt: new Date(), decisionNote: note.slice(0, 500) }).where(eq(schema.customerReturn.id, id));
  return r;
}
