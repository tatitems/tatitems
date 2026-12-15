import "server-only";
import { randomUUID } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { db, schema, type Tx } from "@/db";
import type { CurrentUser } from "@/lib/authz";
import { normalize, yesNo, isoDate, type Column } from "@/lib/excel";
import { productInput } from "@/lib/product-input";
import { inSavepoint, zodMessages, type Importer, type Outcome } from "./common";

const TRACKING: Record<string, "none" | "lot" | "serial"> = { "": "none", aucun: "none", non: "none", lot: "lot", serie: "serial", numerodeserie: "serial", serial: "serial" };
const canCosts = (me: CurrentUser) => me.permissions.has("special:costs");

async function lookups(tx: Pick<Tx, "select">) {
  const categories = await tx.select().from(schema.category).where(eq(schema.category.active, true)).orderBy(asc(schema.category.name));
  const units = await tx.select().from(schema.unit).where(eq(schema.unit.active, true)).orderBy(asc(schema.unit.code));
  const taxes = await tx.select().from(schema.taxRate).where(eq(schema.taxRate.active, true));
  const warehouses = await tx.select().from(schema.warehouse).where(eq(schema.warehouse.active, true));
  return { categories, units, taxes, warehouses };
}

async function columns(me: CurrentUser, tx: Pick<Tx, "select">): Promise<Column[]> {
  const { categories, units, taxes } = await lookups(tx);
  const cols: Column[] = [
    { key: "reference", label: "Référence", required: true, hint: "Code unique interne : lettres, chiffres et . _ - / sans espace.", example: "OZ-ULTRA-01" },
    { key: "designation", label: "Désignation", required: true, hint: "Nom du produit.", example: "Machine à ozone", width: 36 },
    { key: "category", label: "Catégorie", hint: `Nom exact d'une catégorie existante (${categories.map((c) => c.name).join(", ")}).`, width: 28 },
    { key: "brand", label: "Marque", hint: "Nom de la marque ; une marque inconnue est créée." },
    { key: "manufacturerRef", label: "Référence fabricant", hint: "Facultatif." },
    { key: "barcode", label: "Code-barres", hint: "Chiffres ou lettres." },
    { key: "description", label: "Description", hint: "Texte libre.", width: 36 },
    { key: "salePrice", label: "Prix de vente HT", required: true, hint: "En MAD, sans symbole. Virgule ou point.", example: "12500,00" },
    { key: "taxRate", label: "TVA (%)", required: true, hint: `Taux existant : ${taxes.map((t) => Number(t.rate)).join(", ")}.`, example: "20", list: taxes.map((t) => String(Number(t.rate))) },
    { key: "unit", label: "Unité", required: true, hint: `Code de l'unité : ${units.map((u) => `${u.code} (${u.label})`).join(", ")}.`, example: units[0]?.code, list: units.map((u) => u.code) },
  ];
  if (canCosts(me)) cols.push({ key: "purchasePrice", label: "Prix d'achat HT", hint: "En MAD. Colonne lue seulement si vous avez le droit de voir les coûts." });
  cols.push(
    { key: "minStock", label: "Stock minimum", hint: "Seuil d'alerte ; 0 si vide." },
    { key: "maxStock", label: "Stock maximum", hint: "Facultatif." },
    { key: "tracking", label: "Suivi", hint: "aucun, lot ou série.", list: ["aucun", "lot", "série"] },
    { key: "expiry", label: "Péremption suivie", hint: "oui ou non. Exige un suivi par lot ou par série.", list: ["oui", "non"] },
    { key: "customMade", label: "Sur mesure", hint: "oui pour les implants CPMH fabriqués à la commande.", list: ["oui", "non"] },
    { key: "regNumber", label: "N° d'enregistrement", hint: "Enregistrement du dispositif médical, si applicable." },
    { key: "regDate", label: "Date d'enregistrement", hint: "AAAA-MM-JJ ou JJ/MM/AAAA." },
  );
  return cols;
}

const LABELS: Record<string, string> = {
  reference: "Référence",
  designation: "Désignation",
  categoryId: "Catégorie",
  brandId: "Marque",
  manufacturerRef: "Référence fabricant",
  barcode: "Code-barres",
  description: "Description",
  salePrice: "Prix de vente HT",
  taxRateId: "TVA (%)",
  unitCode: "Unité",
  purchasePrice: "Prix d'achat HT",
  minStock: "Stock minimum",
  maxStock: "Stock maximum",
  tracking: "Suivi",
  expiryManaged: "Péremption suivie",
  regDate: "Date d'enregistrement",
};

/** Import du catalogue : création des produits nouveaux ; une référence existante est ignorée (jamais écrasée). */
export const productImporter: Importer = {
  title: "Produits",
  columns: (me) => columns(me, db),
  async run(tx, me, rows) {
    const out: Outcome = { ready: 0, skipped: [], errors: [] };
    const { categories, units, taxes } = await lookups(tx);
    const catByName = new Map<string, number | "ambigu">();
    for (const c of categories) {
      const k = normalize(c.name);
      catByName.set(k, catByName.has(k) ? "ambigu" : c.id);
    }
    const unitBy = new Map<string, string>();
    for (const u of units) {
      unitBy.set(normalize(u.code), u.code);
      unitBy.set(normalize(u.label), u.code);
    }
    const brands = new Map((await tx.select().from(schema.brand)).map((b) => [normalize(b.name), b.id]));
    const existing = new Set((await tx.select({ r: schema.product.reference }).from(schema.product)).map((p) => p.r.toUpperCase()));
    const seen = new Map<string, number>();

    for (const { line, values: v } of rows) {
      const label = `${v.reference} ${v.designation}`.trim();
      const msgs: string[] = [];
      const refKey = v.reference.toUpperCase();
      if (v.reference && seen.has(refKey)) {
        out.errors.push({ line, label, messages: [`Référence en double dans le fichier (déjà ligne ${seen.get(refKey)}).`] });
        continue;
      }
      if (v.reference) seen.set(refKey, line);
      if (v.reference && existing.has(refKey)) {
        out.skipped.push({ line, label, reason: "Référence déjà au catalogue : ligne ignorée, le produit existant n'est pas modifié." });
        continue;
      }

      let categoryId = "";
      if (v.category) {
        const c = catByName.get(normalize(v.category));
        if (c === "ambigu") msgs.push(`Catégorie : « ${v.category} » existe à plusieurs niveaux, renommez-la.`);
        else if (c == null) msgs.push(`Catégorie : « ${v.category} » inconnue (à créer d'abord dans Catalogue › Catégories).`);
        else categoryId = String(c);
      }
      const unitCode = v.unit ? unitBy.get(normalize(v.unit)) : undefined;
      if (v.unit && !unitCode) msgs.push(`Unité : « ${v.unit} » inconnue.`);
      let taxRateId = "";
      if (v.taxRate) {
        const n = Number(v.taxRate.replace("%", "").replace(/\s/g, "").replace(",", "."));
        const t = taxes.find((x) => Number(x.rate) === n) ?? (n > 0 && n <= 1 ? taxes.find((x) => Number(x.rate) === Math.round(n * 10000) / 100) : undefined);
        if (!t) msgs.push(`TVA (%) : taux ${v.taxRate} inconnu.`);
        else taxRateId = t.id;
      }
      const tracking = TRACKING[normalize(v.tracking)];
      if (!tracking) msgs.push("Suivi : aucun, lot ou série.");
      const expiry = yesNo(v.expiry);
      if (expiry == null) msgs.push("Péremption suivie : oui ou non.");
      const custom = yesNo(v.customMade);
      if (custom == null) msgs.push("Sur mesure : oui ou non.");
      const regDate = isoDate(v.regDate);
      if (regDate == null) msgs.push("Date d'enregistrement : date invalide.");

      const parsed = productInput.safeParse({
        reference: v.reference,
        designation: v.designation,
        categoryId,
        brandId: "",
        manufacturerRef: v.manufacturerRef,
        description: v.description,
        barcode: v.barcode,
        // Valeur inconnue déjà signalée plus haut : on évite un second message.
        unitCode: unitCode ?? (v.unit ? "?" : ""),
        purchasePrice: canCosts(me) ? (v.purchasePrice ?? "") : "",
        salePrice: v.salePrice,
        taxRateId: taxRateId || (v.taxRate ? "?" : ""),
        minStock: v.minStock || "0",
        maxStock: v.maxStock,
        defaultWarehouse: "",
        defaultLocation: "",
        tracking: tracking ?? "none",
        expiryManaged: expiry ?? false,
        customMade: custom ?? false,
        isKit: false,
        regNumber: v.regNumber,
        regDate: regDate ?? "",
      });
      if (!parsed.success) msgs.push(...zodMessages(parsed.error, LABELS));
      if (msgs.length || !parsed.success) {
        out.errors.push({ line, label, messages: msgs.length ? msgs : ["Ligne invalide."] });
        continue;
      }

      const data = parsed.data;
      const err = await inSavepoint(tx, async (sp) => {
        let brandId: number | null = null;
        if (v.brand) {
          const k = normalize(v.brand);
          brandId = brands.get(k) ?? null;
          if (brandId == null) {
            const [b] = await sp.insert(schema.brand).values({ name: v.brand.slice(0, 80) }).returning();
            brandId = b.id;
            brands.set(k, b.id);
          }
        }
        const id = randomUUID();
        const values = { ...data, brandId };
        if (!canCosts(me)) delete (values as Partial<typeof values>).purchasePrice;
        await sp.insert(schema.product).values({ id, ...values });
        await sp.insert(schema.productPriceHistory).values({ productId: id, kind: "sale", oldPrice: null, newPrice: data.salePrice, userName: me.name });
        if (canCosts(me) && data.purchasePrice != null) {
          await sp.insert(schema.productPriceHistory).values({ productId: id, kind: "purchase", oldPrice: null, newPrice: data.purchasePrice, userName: me.name });
        }
      });
      if (err) out.errors.push({ line, label, messages: [err] });
      else out.ready++;
    }
    return out;
  },
};
