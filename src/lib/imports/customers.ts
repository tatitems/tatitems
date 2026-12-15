import "server-only";
import { randomUUID } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { normalize, type Column } from "@/lib/excel";
import { customerInput, nextCustomerCode } from "@/lib/customer-input";
import { inSavepoint, zodMessages, type Importer, type Outcome } from "./common";

const COLUMNS: Column[] = [
  { key: "name", label: "Nom ou raison sociale", required: true, hint: "Nom du client.", width: 30 },
  { key: "categoryId", label: "Catégorie", hint: "Catégorie existante (cabinets dentaires, cliniques…) ; vide : non classé.", width: 24 },
  { key: "sector", label: "Secteur", hint: "" },
  { key: "ice", label: "ICE", hint: "15 chiffres (entreprise)." },
  { key: "taxId", label: "IF", hint: "Identifiant fiscal, chiffres." },
  { key: "rc", label: "RC", hint: "Registre du commerce." },
  { key: "address", label: "Adresse", hint: "", width: 30 },
  { key: "city", label: "Ville", hint: "" },
  { key: "phone", label: "Téléphone", hint: "" },
  { key: "email", label: "Email", hint: "", width: 26 },
  { key: "contactName", label: "Contact", hint: "Nom de l'interlocuteur." },
  { key: "contactRole", label: "Fonction du contact", hint: "" },
  { key: "paymentTerms", label: "Conditions de paiement", hint: "Texte libre.", width: 26 },
  { key: "paymentDays", label: "Délai de paiement (jours)", hint: "Nombre entier." },
  { key: "creditLimit", label: "Plafond de crédit (MAD)", hint: "Nombre." },
  { key: "discountPct", label: "Remise propre (%)", hint: "Vide : remise de la catégorie." },
  { key: "notes", label: "Notes", hint: "Aucune donnée de patient.", width: 30 },
];
const LABELS = Object.fromEntries(COLUMNS.map((c) => [c.key, c.label]));

/** Import des clients : un client déjà connu (même ICE ou même nom) est ignoré. */
export const customerImporter: Importer = {
  title: "Clients",
  async columns() {
    const cats = await db.select().from(schema.customerCategory).where(eq(schema.customerCategory.active, true)).orderBy(asc(schema.customerCategory.name));
    const list = cats.map((c) => c.name);
    return COLUMNS.map((c) => (c.key === "categoryId" && list.join(",").length <= 250 ? { ...c, list } : c));
  },
  async run(tx, _me, rows) {
    const out: Outcome = { ready: 0, skipped: [], errors: [] };
    const cats = await tx.select().from(schema.customerCategory).where(eq(schema.customerCategory.active, true));
    const catBy = new Map(cats.map((c) => [normalize(c.name), c.id]));
    const known = await tx.select({ code: schema.customer.code, name: schema.customer.name, ice: schema.customer.ice }).from(schema.customer);
    const byName = new Map(known.map((k) => [normalize(k.name), k.code]));
    const byIce = new Map(known.filter((k) => k.ice).map((k) => [k.ice, k.code]));
    const seenName = new Map<string, number>();
    const seenIce = new Map<string, number>();

    for (const { line, values: v } of rows) {
      const label = v.name;
      const nk = normalize(v.name);
      const ice = v.ice.replace(/\s/g, "");
      if (nk && seenName.has(nk)) {
        out.errors.push({ line, label, messages: [`Client en double dans le fichier (déjà ligne ${seenName.get(nk)}).`] });
        continue;
      }
      if (ice && seenIce.has(ice)) {
        out.errors.push({ line, label, messages: [`ICE en double dans le fichier (déjà ligne ${seenIce.get(ice)}).`] });
        continue;
      }
      if (nk) seenName.set(nk, line);
      if (ice) seenIce.set(ice, line);
      const already = (ice && byIce.get(ice)) || byName.get(nk);
      if (already) {
        out.skipped.push({ line, label, reason: `Déjà enregistré (${already}) : ligne ignorée, la fiche existante n'est pas modifiée.` });
        continue;
      }
      const msgs: string[] = [];
      let categoryId = "";
      if (v.categoryId) {
        const id = catBy.get(normalize(v.categoryId));
        if (id == null) msgs.push(`Catégorie : « ${v.categoryId} » inconnue.`);
        else categoryId = String(id);
      }
      const parsed = customerInput.safeParse({ ...v, ice, categoryId, salesRepId: "" });
      if (!parsed.success) msgs.push(...zodMessages(parsed.error, LABELS));
      if (msgs.length || !parsed.success) {
        out.errors.push({ line, label, messages: msgs });
        continue;
      }
      const d = parsed.data;
      const err = await inSavepoint(tx, async (sp) => {
        await sp.insert(schema.customer).values({ id: randomUUID(), code: await nextCustomerCode(sp), ...d, creditLimit: d.creditLimit == null ? null : String(d.creditLimit), discountPct: d.discountPct == null ? null : String(d.discountPct) });
      });
      if (err) out.errors.push({ line, label, messages: [err] });
      else out.ready++;
    }
    return out;
  },
};
