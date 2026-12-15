"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, asc, eq, ne } from "drizzle-orm";
import { db, schema } from "@/db";
import { assertPermission, can, type CurrentUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { failure, type ActionState } from "@/lib/action-state";
import { applyMovement, lotForEntry, receiveTransfer, recordMovement, reverseMovement, type MovementInput, type Tx } from "@/lib/stock-moves";
import { todayMorocco, unsellableReason } from "@/lib/lots";
import { fmtQty, isMovementType, MOVEMENT_TYPES, parseQty, typeLabel } from "@/lib/stock-types";

const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

type Err = { ok: false; message?: string; fieldErrors: Record<string, string> };
const err = (field: string, message: string): Err => ({ ok: false, message: "Vérifiez les champs signalés.", fieldErrors: { [field]: message } });

/** Stock d'un produit, pour le formulaire de mouvement (choix de l'emplacement et du lot, FEFO). */
export async function productStockOptions(productId: string) {
  await assertPermission("stock", "view");
  const [p] = await db
    .select({ id: schema.product.id, tracking: schema.product.tracking, expiryManaged: schema.product.expiryManaged, unit: schema.product.unitCode, active: schema.product.active })
    .from(schema.product)
    .where(eq(schema.product.id, productId));
  if (!p) return null;
  const rows = await db
    .select({
      warehouse: schema.stockBalance.warehouse,
      location: schema.stockBalance.location,
      lotId: schema.stockBalance.lotId,
      qty: schema.stockBalance.qty,
      lot: schema.stockLot.number,
      expiry: schema.stockLot.expiryDate,
      blocked: schema.stockLot.blocked,
    })
    .from(schema.stockBalance)
    .leftJoin(schema.stockLot, eq(schema.stockLot.id, schema.stockBalance.lotId))
    .where(and(eq(schema.stockBalance.productId, productId), ne(schema.stockBalance.qty, "0")))
    // Premier expiré, premier sorti (SFD 5.5) : le premier proposé est celui qui expire le plus tôt.
    .orderBy(asc(schema.stockLot.expiryDate), asc(schema.stockBalance.location));
  return { ...p, balances: rows.map((r) => ({ ...r, qty: Number(r.qty) })) };
}

async function parseMovement(me: CurrentUser, form: FormData, tx: Tx): Promise<MovementInput[] | Err> {
  const type = s(form, "type");
  if (!isMovementType(type) || !MOVEMENT_TYPES[type].manual) return err("type", "Type de mouvement inconnu.");
  const def: { family: string; reason?: boolean } = MOVEMENT_TYPES[type];

  const [p] = await tx.select().from(schema.product).where(eq(schema.product.id, s(form, "productId")));
  if (!p) return err("productId", "Choisissez un produit.");
  if (!p.active && def.family === "in") return err("productId", "Produit désactivé : aucune entrée possible.");
  if (p.isKit) return err("productId", "Un kit n'a pas de stock propre : faites les mouvements sur ses composants.");

  const warehouses = await tx.select().from(schema.warehouse);
  const wh = (code: string) => warehouses.find((w) => w.code === code && w.active);

  const reason = s(form, "reason");
  if (def.reason && reason.length < 3) return err("reason", "Motif obligatoire pour ce type de mouvement.");
  const allowNegative = form.get("allowNegative") === "on";
  if (allowNegative && !me.permissions.has("special:negative_stock")) return err("allowNegative", "Réservé à un administrateur.");

  const common = { type, productId: p.id, docRef: s(form, "docRef").slice(0, 80), reason: reason.slice(0, 500), comment: s(form, "comment").slice(0, 1000), allowNegative };

  // Origine (sorties et transferts) : « emplacement|lot » choisi parmi le stock existant.
  let fromWarehouse: string | null = null;
  let fromLocation = "";
  let lotId: number | null = null;
  if (def.family !== "in") {
    const w = wh(s(form, "fromWarehouse"));
    if (!w) return err("fromWarehouse", "Dépôt d'origine obligatoire.");
    fromWarehouse = w.code;
    const [loc, lot] = s(form, "source").split("|");
    fromLocation = (loc ?? "").slice(0, 80);
    lotId = lot ? Number(lot) : null;
    if (p.tracking !== "none") {
      if (!lotId) return err("source", p.tracking === "serial" ? "Choisissez le numéro de série." : "Choisissez le lot.");
      const [l] = await tx.select().from(schema.stockLot).where(and(eq(schema.stockLot.id, lotId), eq(schema.stockLot.productId, p.id)));
      if (!l) return err("source", "Lot inconnu pour ce produit.");
      // Un lot bloqué ou expiré ne redevient pas vendable (SFD 5.5) : il reste en Quarantaine ou part au rebut.
      const why = type === "quarantine_release" ? unsellableReason(l, todayMorocco()) : null;
      if (why) return err("source", `${why} Il ne peut pas être libéré.`);
    } else lotId = null;
    if (w.quarantine && !["scrap", "damaged", "expired", "adjust_out", "quarantine_release", "transfer_loc"].includes(type)) {
      return err("fromWarehouse", "Le stock en Quarantaine ne sort que par libération, mise au rebut ou déclassement.");
    }
    if (type === "quarantine_release" && !w.quarantine) return err("fromWarehouse", "La libération part du dépôt Quarantaine.");
  }

  // Destination (entrées et transferts)
  let toWarehouse: string | null = null;
  let toLocation = s(form, "toLocation").slice(0, 80);
  if (def.family !== "out") {
    if (type === "transfer_loc") {
      toWarehouse = fromWarehouse;
      if (toLocation === fromLocation) return err("toLocation", "Indiquez un emplacement différent de l'emplacement actuel.");
    } else {
      const w = wh(s(form, "toWarehouse"));
      if (!w) return err("toWarehouse", "Dépôt de destination obligatoire.");
      toWarehouse = w.code;
      if (type === "transfer_wh" && toWarehouse === fromWarehouse) return err("toWarehouse", "Choisissez un autre dépôt (ou « Changement d'emplacement »).");
      if (type === "quarantine_release" && w.quarantine) return err("toWarehouse", "Choisissez un dépôt de vente.");
      if (type === "quarantine_in" && !w.quarantine) return err("toWarehouse", "Choisissez le dépôt Quarantaine.");
      if (type === "transfer_wh" && w.quarantine) return err("toWarehouse", "Pour isoler un produit, utilisez « Mise en Quarantaine ».");
    }
  } else toLocation = "";

  // Coût d'entrée : saisi seulement par qui a le droit « coûts » (SFD 13) ; sinon coût moyen actuel.
  let unitCost: number | null = null;
  if (def.family === "in" && me.permissions.has("special:costs") && s(form, "unitCost")) {
    const c = Number(s(form, "unitCost").replace(/\s/g, "").replace(",", "."));
    if (!Number.isFinite(c) || c < 0) return err("unitCost", "Coût invalide.");
    unitCost = Math.round(c * 10000) / 10000;
  }
  if (type === "initial" && unitCost == null) unitCost = p.avgCost != null ? Number(p.avgCost) : p.purchasePrice != null ? Number(p.purchasePrice) : null;

  // Entrée d'un produit suivi : lot saisi, ou un numéro de série par ligne.
  if (def.family === "in" && p.tracking !== "none") {
    const expiryDate = s(form, "expiryDate") || null;
    const mfgDate = s(form, "mfgDate") || null;
    if (expiryDate && !isDate(expiryDate)) return err("expiryDate", "Date invalide.");
    if (mfgDate && !isDate(mfgDate)) return err("mfgDate", "Date invalide.");
    if (p.tracking === "serial") {
      const serials = [...new Set(s(form, "serials").split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean))];
      if (!serials.length) return err("serials", "Saisissez au moins un numéro de série.");
      if (serials.length > 200) return err("serials", "200 numéros au plus à la fois.");
      const out: MovementInput[] = [];
      for (const n of serials) {
        if (n.length > 60) return err("serials", `Numéro trop long : ${n.slice(0, 20)}…`);
        const id = await lotForEntry(tx, p, n, { expiryDate, mfgDate });
        out.push({ ...common, quantity: 1, lotId: id, fromWarehouse, fromLocation, toWarehouse, toLocation, unitCost });
      }
      return out;
    }
    const number = s(form, "lotNumber");
    if (!number) return err("lotNumber", "Numéro de lot obligatoire.");
    if (number.length > 60) return err("lotNumber", "60 caractères au plus.");
    lotId = await lotForEntry(tx, p, number, { expiryDate, mfgDate });
  }

  const quantity = parseQty(s(form, "quantity"));
  if (!quantity) return err("quantity", "Quantité positive attendue (3 décimales au plus).");
  if (p.tracking === "serial" && quantity !== 1) return err("quantity", "Un numéro de série correspond à une seule unité.");

  return [{ ...common, quantity, lotId, fromWarehouse, fromLocation, toWarehouse, toLocation, unitCost }];
}

class Invalid extends Error {
  constructor(public state: Err) {
    super("invalid");
  }
}

export async function createMovement(_: ActionState, form: FormData): Promise<ActionState> {
  let target = "";
  try {
    const me = await assertPermission("stock", "create");
    const canApprove = can(me, "stock", "validate");
    const rows = await db.transaction(async (tx) => {
      const parsed = await parseMovement(me, form, tx);
      if (!Array.isArray(parsed)) throw new Invalid(parsed);
      const done = [];
      for (const m of parsed) done.push(await recordMovement(tx, me, m, canApprove));
      const [p] = await tx.select({ ref: schema.product.reference }).from(schema.product).where(eq(schema.product.id, parsed[0].productId));
      const total = parsed.reduce((a, m) => a + m.quantity, 0);
      await writeAudit(tx, me, {
        action: done[0].status === "pending" ? "submit" : "create",
        entity: "stock_movement",
        entityId: String(done[0].id),
        summary: `${typeLabel(parsed[0].type)} ${done.length > 1 ? `${done[0].number} à ${done.at(-1)!.number}` : done[0].number} : ${fmtQty(total)} × ${p.ref}${
          done[0].status === "pending" ? " (à valider)" : ""
        }`,
      });
      return done;
    });
    revalidatePath("/stock", "layout");
    target = rows.length === 1 ? `/stock/mouvements/${rows[0].id}` : `/stock/produit/${rows[0].productId}`;
  } catch (e) {
    if (e instanceof Invalid) return e.state;
    return failure(e);
  }
  redirect(target);
}

async function loadMovement(tx: Tx, id: number) {
  const [mv] = await tx.select().from(schema.stockMovement).where(eq(schema.stockMovement.id, id)).for("update");
  if (!mv) throw new Error("Mouvement introuvable.");
  return mv;
}

export async function approveMovement(id: number, _: ActionState, __: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("stock", "validate");
    await db.transaction(async (tx) => {
      const mv = await loadMovement(tx, id);
      if (mv.status !== "pending") throw new Error("Ce mouvement n'est plus à valider.");
      await applyMovement(tx, mv, me);
      await writeAudit(tx, me, { action: "validate", entity: "stock_movement", entityId: String(id), summary: `Mouvement validé : ${mv.number} (${typeLabel(mv.type)})` });
    });
    revalidatePath("/stock", "layout");
    return { ok: true, message: "Mouvement validé : le stock est mis à jour." };
  } catch (e) {
    return failure(e);
  }
}

export async function rejectMovement(id: number, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("stock", "validate");
    const why = s(form, "why");
    if (why.length < 3) return err("why", "Indiquez la raison du refus.");
    await db.transaction(async (tx) => {
      const mv = await loadMovement(tx, id);
      if (mv.status !== "pending") throw new Error("Ce mouvement n'est plus à valider.");
      await tx
        .update(schema.stockMovement)
        .set({ status: "rejected", approvedBy: me.id, approvedByName: me.name, approvedAt: new Date(), comment: [mv.comment, `Refusé : ${why}`].filter(Boolean).join("\n") })
        .where(eq(schema.stockMovement.id, id));
      await writeAudit(tx, me, { action: "reject", entity: "stock_movement", entityId: String(id), summary: `Mouvement refusé : ${mv.number} – ${why}` });
    });
    revalidatePath("/stock", "layout");
    return { ok: true, message: "Mouvement refusé." };
  } catch (e) {
    return failure(e);
  }
}

export async function receiveMovement(id: number, _: ActionState, __: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("stock", "edit");
    await db.transaction(async (tx) => {
      const mv = await loadMovement(tx, id);
      await receiveTransfer(tx, mv);
      await writeAudit(tx, me, { action: "receive", entity: "stock_movement", entityId: String(id), summary: `Transfert reçu : ${mv.number} (${fmtQty(mv.quantity)})` });
    });
    revalidatePath("/stock", "layout");
    return { ok: true, message: "Transfert reçu : le stock de destination est mis à jour." };
  } catch (e) {
    return failure(e);
  }
}

/** Contre-mouvement : réservé aux responsables (droit stock:validate). */
export async function reverseMovementAction(id: number, _: ActionState, form: FormData): Promise<ActionState> {
  let newId = 0;
  try {
    const me = await assertPermission("stock", "validate");
    const why = s(form, "why");
    if (why.length < 3) return err("why", "Motif obligatoire.");
    const allowNegative = form.get("allowNegative") === "on";
    if (allowNegative && !me.permissions.has("special:negative_stock")) return err("allowNegative", "Réservé à un administrateur.");
    await db.transaction(async (tx) => {
      const mv = await loadMovement(tx, id);
      const r = await reverseMovement(tx, mv, me, why, allowNegative);
      newId = r.id;
      await writeAudit(tx, me, { action: "reverse", entity: "stock_movement", entityId: String(id), summary: `Contre-mouvement ${r.number} de ${mv.number} – ${why}` });
    });
    revalidatePath("/stock", "layout");
  } catch (e) {
    return failure(e);
  }
  redirect(`/stock/mouvements/${newId}`);
}

