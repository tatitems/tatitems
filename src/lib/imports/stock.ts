import "server-only";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { CurrentUser } from "@/lib/authz";
import { isoDate, normalize, type Column } from "@/lib/excel";
import { lotForEntry, recordMovement } from "@/lib/stock-moves";
import { parseQty } from "@/lib/stock-types";
import { inSavepoint, type Importer, type Outcome } from "./common";

const canCosts = (me: CurrentUser) => me.permissions.has("special:costs");

async function columns(me: CurrentUser): Promise<Column[]> {
  const wh = await db
    .select()
    .from(schema.warehouse)
    .where(and(eq(schema.warehouse.active, true), eq(schema.warehouse.quarantine, false)))
    .orderBy(asc(schema.warehouse.name));
  const cols: Column[] = [
    { key: "reference", label: "Référence", required: true, hint: "Référence d'un produit déjà au catalogue (importez d'abord le catalogue).", example: "OZ-ULTRA-01" },
    { key: "warehouse", label: "Dépôt", required: true, hint: `Code du dépôt : ${wh.map((w) => `${w.code} (${w.name})`).join(", ")}. La Quarantaine est exclue.`, example: wh[0]?.code, list: wh.map((w) => w.code) },
    { key: "location", label: "Emplacement", hint: "Facultatif : rayon, étagère…", example: "A-01" },
    { key: "quantity", label: "Quantité", required: true, hint: "Quantité en stock, positive. Un numéro de série = une ligne de quantité 1.", example: "4" },
    { key: "lot", label: "N° de lot ou de série", hint: "Obligatoire pour un produit suivi par lot ou par numéro de série.", width: 22 },
    { key: "expiryDate", label: "Date d'expiration", hint: "AAAA-MM-JJ ou JJ/MM/AAAA. Obligatoire si la péremption du produit est suivie." },
    { key: "mfgDate", label: "Date de fabrication", hint: "Facultatif." },
  ];
  if (canCosts(me)) {
    cols.splice(4, 0, {
      key: "unitCost",
      label: "Coût unitaire HT",
      hint: "En MAD : valeur d'entrée du stock (coût moyen pondéré). Vide : prix d'achat de la fiche produit.",
      example: "8500,00",
    });
  }
  return cols;
}

/**
 * Reprise du stock initial (SFD 17.6) : chaque ligne devient un mouvement « entrée initiale », jamais une saisie directe.
 * Une ligne déjà reprise (même produit, dépôt, emplacement et lot) est ignorée, pour qu'un second import ne double pas le stock.
 */
export const stockImporter: Importer = {
  title: "Stock initial",
  columns,
  async run(tx, me, rows) {
    const out: Outcome = { ready: 0, skipped: [], errors: [] };
    const products = new Map((await tx.select().from(schema.product)).map((p) => [p.reference.toUpperCase(), p]));
    const warehouses = await tx.select().from(schema.warehouse).where(eq(schema.warehouse.active, true));
    const whBy = new Map<string, (typeof warehouses)[number]>();
    for (const w of warehouses) {
      whBy.set(normalize(w.code), w);
      whBy.set(normalize(w.name), w);
    }
    const seen = new Map<string, number>();

    for (const { line, values: v } of rows) {
      const label = [v.reference, v.lot].filter(Boolean).join(" · ");
      const msgs: string[] = [];
      const p = products.get(v.reference.toUpperCase());
      if (!v.reference) msgs.push("Référence obligatoire.");
      else if (!p) msgs.push(`Référence : ${v.reference} inconnue au catalogue.`);
      else if (p.isKit) msgs.push("Un kit n'a pas de stock propre : reprenez le stock de ses composants.");
      else if (!p.active) msgs.push("Produit désactivé.");
      const w = whBy.get(normalize(v.warehouse));
      if (!v.warehouse) msgs.push("Dépôt obligatoire.");
      else if (!w) msgs.push(`Dépôt : « ${v.warehouse} » inconnu.`);
      else if (w.quarantine) msgs.push("Le stock initial ne va pas en Quarantaine.");
      const quantity = parseQty(v.quantity);
      if (quantity == null) msgs.push("Quantité : nombre positif attendu (3 décimales au plus).");
      const location = v.location.slice(0, 80);
      const lot = v.lot.slice(0, 60);
      const expiryDate = isoDate(v.expiryDate);
      if (expiryDate == null) msgs.push("Date d'expiration : date invalide.");
      const mfgDate = isoDate(v.mfgDate);
      if (mfgDate == null) msgs.push("Date de fabrication : date invalide.");
      let unitCost: number | null = null;
      if (canCosts(me) && v.unitCost) {
        const c = Number(v.unitCost.replace(/\s/g, "").replace(",", "."));
        if (!Number.isFinite(c) || c < 0) msgs.push("Coût unitaire HT : nombre positif attendu.");
        else unitCost = Math.round(c * 10000) / 10000;
      }
      if (p && !p.isKit) {
        if (p.tracking !== "none" && !lot) msgs.push(p.tracking === "serial" ? "N° de série obligatoire pour ce produit." : "N° de lot obligatoire pour ce produit.");
        if (p.tracking === "none" && lot) msgs.push("Ce produit n'est pas suivi par lot : laissez le n° de lot vide.");
        if (p.tracking === "serial" && quantity != null && quantity !== 1) msgs.push("Un numéro de série correspond à une seule unité (quantité 1).");
        if (p.expiryManaged && !expiryDate) msgs.push("Date d'expiration obligatoire pour ce produit.");
      }
      if (msgs.length || !p || !w || quantity == null) {
        out.errors.push({ line, label, messages: msgs });
        continue;
      }

      const key = [p.id, w.code, normalize(location), lot.toUpperCase()].join("|");
      const dupKey = p.tracking === "serial" ? [p.id, lot.toUpperCase()].join("|") : key;
      if (seen.has(dupKey)) {
        out.errors.push({ line, label, messages: [`Même ${p.tracking === "serial" ? "numéro de série" : "produit, dépôt, emplacement et lot"} que la ligne ${seen.get(dupKey)}.`] });
        continue;
      }
      seen.set(dupKey, line);

      const lotRow = lot
        ? (await tx.select().from(schema.stockLot).where(and(eq(schema.stockLot.productId, p.id), eq(schema.stockLot.number, lot))))[0]
        : undefined;
      const [done] = await tx
        .select({ number: schema.stockMovement.number })
        .from(schema.stockMovement)
        .where(
          and(
            eq(schema.stockMovement.type, "initial"),
            eq(schema.stockMovement.status, "validated"),
            isNull(schema.stockMovement.reversedBy),
            eq(schema.stockMovement.productId, p.id),
            eq(schema.stockMovement.toWarehouse, w.code),
            eq(schema.stockMovement.toLocation, location),
            lot ? (lotRow ? eq(schema.stockMovement.lotId, lotRow.id) : sql`false`) : isNull(schema.stockMovement.lotId),
          ),
        )
        .limit(1);
      if (done) {
        out.skipped.push({ line, label, reason: `Déjà repris (${done.number}) : ligne ignorée pour ne pas doubler le stock.` });
        continue;
      }

      const cost = unitCost ?? (p.avgCost != null ? Number(p.avgCost) : p.purchasePrice != null ? Number(p.purchasePrice) : null);
      const err = await inSavepoint(tx, async (sp) => {
        const lotId = p.tracking === "none" ? null : await lotForEntry(sp, p, lot, { expiryDate: expiryDate || null, mfgDate: mfgDate || null });
        await recordMovement(
          sp,
          me,
          {
            type: "initial",
            productId: p.id,
            quantity,
            lotId,
            fromWarehouse: null,
            fromLocation: "",
            toWarehouse: w.code,
            toLocation: location,
            unitCost: cost,
            docRef: "Reprise Excel",
            reason: "Reprise du stock initial",
            comment: "",
            allowNegative: false,
          },
          true,
        );
      });
      if (err) out.errors.push({ line, label, messages: [err] });
      else out.ready++;
    }
    return out;
  },
};
