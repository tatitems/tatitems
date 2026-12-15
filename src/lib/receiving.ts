import { and, eq, inArray, isNull } from "drizzle-orm";
import type { Tx } from "@/db";
import * as schema from "@/db/schema";
import { todayMorocco } from "@/lib/lots";
import { nextDocumentNumber } from "@/lib/numbering";
import { receptionStatus } from "@/lib/purchase";
import { lotForEntry, moroccoYear, recordMovement, reverseMovement, StockError } from "@/lib/stock-moves";

/** Ligne saisie à la réception : une ligne de commande peut être reçue en plusieurs lots, conformes ou non. */
export type ReceiptRowInput = {
  orderLineId: number;
  quantity: number;
  conforming: boolean;
  issue: string;
  lot: string;
  /** Produits suivis par numéro de série : un numéro par unité. */
  serials: string[];
  expiryDate: string | null;
  mfgDate: string | null;
  location: string;
};

export type ReceiptInput = {
  orderId: number;
  warehouse: string;
  receivedDate: string;
  deliveryNote: string;
  comment: string;
  rows: ReceiptRowInput[];
};

type Me = { id: string; name: string };

const r4 = (n: number) => Math.round(n * 10000) / 10000;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Statuts de commande qui acceptent une réception. */
export const RECEIVABLE = ["approved", "sent", "partial"];

/**
 * Coût d'entrée unitaire en MAD d'une ligne : prix net de remise, plus sa part des frais de transport
 * de la commande (au prorata de la valeur), converti au taux de la commande. Les frais d'approche
 * d'un dossier d'import s'ajouteront ensuite (étape dossiers d'import).
 */
export function receiptUnitCost(line: { quantity: number; lineHt: number }, linesHt: number, shipping: number, rate: number) {
  if (line.quantity <= 0) return 0;
  const share = linesHt > 0 ? (shipping * line.lineHt) / linesHt : 0;
  return r4(((line.lineHt + share) / line.quantity) * rate);
}

/** Enregistre une réception : contrôles, mouvements « Réception fournisseur », quantités reçues et statut de la commande. */
export async function receiveOrder(tx: Tx, me: Me, input: ReceiptInput) {
  const [po] = await tx.select().from(schema.purchaseOrder).where(eq(schema.purchaseOrder.id, input.orderId)).for("update");
  if (!po) throw new StockError("Commande introuvable.");
  if (!RECEIVABLE.includes(po.status)) throw new StockError("Seule une commande validée, envoyée ou partiellement réceptionnée se réceptionne.");
  const [wh] = await tx.select().from(schema.warehouse).where(eq(schema.warehouse.code, input.warehouse));
  if (!wh || !wh.active || wh.quarantine) throw new StockError("Choisissez le dépôt de réception (hors Quarantaine).");
  const [quar] = await tx.select().from(schema.warehouse).where(and(eq(schema.warehouse.quarantine, true), eq(schema.warehouse.active, true))).limit(1);
  if (input.receivedDate > todayMorocco()) throw new StockError("La date de réception ne peut pas être dans le futur.");
  if (!input.rows.length) throw new StockError("Saisissez au moins une quantité reçue.");

  const lines = await tx.select().from(schema.purchaseOrderLine).where(eq(schema.purchaseOrderLine.orderId, po.id));
  const byLine = new Map(lines.map((l) => [l.id, l]));
  const products = await tx.select().from(schema.product).where(inArray(schema.product.id, [...new Set(lines.map((l) => l.productId))]));
  const prod = new Map(products.map((p) => [p.id, p]));
  const linesHt = lines.reduce((s, l) => s + Number(l.lineHt), 0);
  const today = todayMorocco();

  // Contrôles avant toute écriture.
  const totals = new Map<number, number>();
  for (const r of input.rows) {
    const l = byLine.get(r.orderLineId);
    if (!l) throw new StockError("Ligne de commande inconnue.");
    const p = prod.get(l.productId)!;
    const tag = `Ligne ${l.position} (${p.reference})`;
    if (p.tracking === "serial") {
      if (!r.serials.length) throw new StockError(`${tag} : saisissez les numéros de série reçus.`);
      if (new Set(r.serials).size !== r.serials.length) throw new StockError(`${tag} : numéro de série en double.`);
      r.quantity = r.serials.length;
    }
    if (!(r.quantity > 0)) throw new StockError(`${tag} : quantité reçue positive attendue.`);
    if (p.tracking === "lot" && !r.lot) throw new StockError(`${tag} : n° de lot obligatoire.`);
    if (p.expiryManaged && !r.expiryDate) throw new StockError(`${tag} : date d'expiration obligatoire.`);
    if (r.conforming && r.expiryDate && r.expiryDate <= today) throw new StockError(`${tag} : lot expiré, à réceptionner comme non conforme (Quarantaine).`);
    if (!r.conforming && r.issue.trim().length < 3) throw new StockError(`${tag} : indiquez le motif de non-conformité.`);
    if (!r.conforming && !quar) throw new StockError("Aucun dépôt Quarantaine actif pour les produits non conformes.");
    totals.set(l.id, r3((totals.get(l.id) ?? 0) + r.quantity));
  }
  for (const [id, q] of totals) {
    const l = byLine.get(id)!;
    const rest = r3(Number(l.quantity) - Number(l.receivedQty));
    if (q > rest) throw new StockError(`Ligne ${l.position} : ${q} reçu(s) pour ${rest} restant(s) à recevoir. Un surplus se traite avec le fournisseur, pas en réception.`);
  }

  const number = await nextDocumentNumber(tx, "BRF", moroccoYear());
  const [rc] = await tx
    .insert(schema.purchaseReceipt)
    .values({
      number,
      orderId: po.id,
      warehouse: wh.code,
      receivedDate: input.receivedDate,
      deliveryNote: input.deliveryNote,
      comment: input.comment,
      createdBy: me.id,
      createdByName: me.name,
    })
    .returning();

  for (const r of input.rows) {
    const l = byLine.get(r.orderLineId)!;
    const p = prod.get(l.productId)!;
    const unitCost = receiptUnitCost({ quantity: Number(l.quantity), lineHt: Number(l.lineHt) }, linesHt, Number(po.shippingCost), Number(po.exchangeRate));
    const to = r.conforming ? wh.code : quar!.code;
    const location = r.conforming ? r.location : "";
    const units = p.tracking === "serial" ? r.serials.map((n) => ({ lot: n, qty: 1 })) : [{ lot: r.lot, qty: r.quantity }];
    for (const u of units) {
      const lotId = p.tracking === "none" ? null : await lotForEntry(tx, p, u.lot, { expiryDate: r.expiryDate, mfgDate: r.mfgDate });
      if (lotId) {
        await tx
          .update(schema.stockLot)
          .set({ supplierId: po.supplierId })
          .where(and(eq(schema.stockLot.id, lotId), isNull(schema.stockLot.supplierId)));
      }
      const mv = await recordMovement(
        tx,
        me,
        {
          type: "reception",
          productId: p.id,
          quantity: u.qty,
          lotId,
          fromWarehouse: null,
          fromLocation: "",
          toWarehouse: to,
          toLocation: location,
          unitCost,
          docRef: `${number} · ${po.number}`,
          reason: r.conforming ? "" : `Non conforme : ${r.issue.trim()}`,
          comment: "",
          allowNegative: false,
        },
        true,
      );
      await tx.insert(schema.purchaseReceiptLine).values({
        receiptId: rc.id,
        orderLineId: l.id,
        productId: p.id,
        quantity: String(u.qty),
        conforming: r.conforming,
        issue: r.conforming ? "" : r.issue.trim(),
        lotId,
        location,
        unitCostMad: String(unitCost),
        movementId: mv.id,
      });
    }
    // Prix d'achat de la fiche : dernier coût d'acquisition en MAD (les frais d'approche s'y ajoutent à la clôture du dossier d'import).
    await tx.update(schema.product).set({ purchasePrice: String(unitCost) }).where(eq(schema.product.id, p.id));
    l.receivedQty = String(r3(Number(l.receivedQty) + r.quantity));
    await tx.update(schema.purchaseOrderLine).set({ receivedQty: l.receivedQty }).where(eq(schema.purchaseOrderLine.id, l.id));
  }

  const status = receptionStatus(lines.map((l) => ({ quantity: Number(l.quantity), receivedQty: Number(l.receivedQty) })));
  await tx.update(schema.purchaseOrder).set({ status, updatedAt: new Date() }).where(eq(schema.purchaseOrder.id, po.id));
  return { receipt: rc, order: po, status };
}

/**
 * Annulation d'une réception saisie par erreur : chaque mouvement reçoit son contre-mouvement
 * (impossible si le stock a déjà été vendu ou déplacé), et les quantités reçues de la commande baissent.
 */
export async function cancelReceipt(tx: Tx, me: Me, receiptId: number, reason: string) {
  const [rc] = await tx.select().from(schema.purchaseReceipt).where(eq(schema.purchaseReceipt.id, receiptId)).for("update");
  if (!rc) throw new StockError("Réception introuvable.");
  if (rc.status !== "validated") throw new StockError("Cette réception est déjà annulée.");
  const [po] = await tx.select().from(schema.purchaseOrder).where(eq(schema.purchaseOrder.id, rc.orderId)).for("update");
  const [dim] = await tx
    .select({ number: schema.importFile.number })
    .from(schema.importFileOrder)
    .innerJoin(schema.importFile, eq(schema.importFile.id, schema.importFileOrder.fileId))
    .where(and(eq(schema.importFileOrder.orderId, rc.orderId), eq(schema.importFile.status, "closed")));
  if (dim) throw new StockError(`La commande fait partie du dossier d'import ${dim.number}, clôturé : rouvrez-le avant d'annuler la réception.`);
  const rlines = await tx.select().from(schema.purchaseReceiptLine).where(eq(schema.purchaseReceiptLine.receiptId, rc.id));
  for (const rl of rlines) {
    if (rl.movementId) {
      const [mv] = await tx.select().from(schema.stockMovement).where(eq(schema.stockMovement.id, rl.movementId));
      await reverseMovement(tx, mv, me, `Annulation de la réception ${rc.number} : ${reason}`, false);
    }
  }
  const lines = await tx.select().from(schema.purchaseOrderLine).where(eq(schema.purchaseOrderLine.orderId, rc.orderId));
  for (const l of lines) {
    const q = rlines.filter((x) => x.orderLineId === l.id).reduce((s, x) => s + Number(x.quantity), 0);
    if (!q) continue;
    l.receivedQty = String(Math.max(0, r3(Number(l.receivedQty) - q)));
    await tx.update(schema.purchaseOrderLine).set({ receivedQty: l.receivedQty }).where(eq(schema.purchaseOrderLine.id, l.id));
  }
  const status = receptionStatus(lines.map((l) => ({ quantity: Number(l.quantity), receivedQty: Number(l.receivedQty) })));
  await tx.update(schema.purchaseOrder).set({ status, updatedAt: new Date() }).where(eq(schema.purchaseOrder.id, rc.orderId));
  await tx
    .update(schema.purchaseReceipt)
    .set({ status: "cancelled", cancelledAt: new Date(), cancelledByName: me.name, cancelReason: reason })
    .where(eq(schema.purchaseReceipt.id, rc.id));
  return { receipt: rc, order: po };
}
