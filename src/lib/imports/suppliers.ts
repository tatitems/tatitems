import "server-only";
import { randomUUID } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { COUNTRIES } from "@/lib/countries";
import { normalize, type Column } from "@/lib/excel";
import { nextSupplierCode, supplierInput } from "@/lib/supplier-input";
import { inSavepoint, zodMessages, type Importer, type Outcome } from "./common";

const COLUMNS: Column[] = [
  { key: "tradeName", label: "Nom commercial", required: true, hint: "Nom usuel du fournisseur.", width: 28 },
  { key: "legalName", label: "Raison sociale", hint: "Nom légal, si différent.", width: 28 },
  { key: "country", label: "Pays", required: true, hint: "Code ISO à 2 lettres (MA, FR, BR…) ou nom en français.", example: "Brésil" },
  { key: "address", label: "Adresse", hint: "", width: 30 },
  { key: "city", label: "Ville", hint: "" },
  { key: "phone", label: "Téléphone", hint: "" },
  { key: "email", label: "Email", hint: "", width: 26 },
  { key: "website", label: "Site web", hint: "" },
  { key: "contactName", label: "Contact", hint: "Nom de l'interlocuteur." },
  { key: "contactPhone", label: "Téléphone du contact", hint: "" },
  { key: "contactEmail", label: "Email du contact", hint: "", width: 26 },
  { key: "ice", label: "ICE", hint: "15 chiffres (fournisseur marocain)." },
  { key: "taxId", label: "IF", hint: "Identifiant fiscal, chiffres." },
  { key: "rc", label: "RC", hint: "Registre du commerce." },
  { key: "paymentTerms", label: "Conditions de paiement", hint: "Texte libre.", width: 26 },
  { key: "paymentDays", label: "Délai de paiement (jours)", hint: "Nombre entier." },
  { key: "currency", label: "Devise", required: true, hint: "Code ISO de la devise : MAD, EUR, USD…", example: "EUR" },
  { key: "bankName", label: "Banque", hint: "" },
  { key: "iban", label: "IBAN ou RIB", hint: "Contrôlé par sa clé.", width: 30 },
  { key: "swift", label: "SWIFT", hint: "8 ou 11 caractères." },
  { key: "docLanguage", label: "Langue des documents", hint: "fr ou en ; vide : français pour le Maroc, anglais sinon.", list: ["fr", "en"] },
  { key: "leadTimeDays", label: "Délai de livraison (jours)", hint: "Nombre entier." },
  { key: "notes", label: "Notes", hint: "", width: 30 },
];
const LABELS = Object.fromEntries(COLUMNS.map((c) => [c.key, c.label]));

const LANG: Record<string, string> = { "": "", fr: "fr", francais: "fr", french: "fr", en: "en", anglais: "en", english: "en" };

/** Import des fournisseurs : un fournisseur déjà connu (même ICE ou même nom commercial) est ignoré. */
export const supplierImporter: Importer = {
  title: "Fournisseurs",
  async columns() {
    const cur = await db.select().from(schema.currency).where(eq(schema.currency.active, true)).orderBy(asc(schema.currency.code));
    return COLUMNS.map((c) => (c.key === "currency" ? { ...c, list: cur.map((x) => x.code) } : c));
  },
  async run(tx, _me, rows) {
    const out: Outcome = { ready: 0, skipped: [], errors: [] };
    const countryBy = new Map<string, string>();
    for (const c of COUNTRIES) {
      countryBy.set(normalize(c.code), c.code);
      countryBy.set(normalize(c.name), c.code);
    }
    const currencies = new Set((await tx.select().from(schema.currency).where(eq(schema.currency.active, true))).map((c) => c.code));
    const known = await tx.select({ code: schema.supplier.code, name: schema.supplier.tradeName, ice: schema.supplier.ice }).from(schema.supplier);
    const byName = new Map(known.map((k) => [normalize(k.name), k.code]));
    const byIce = new Map(known.filter((k) => k.ice).map((k) => [k.ice, k.code]));
    const seenName = new Map<string, number>();
    const seenIce = new Map<string, number>();

    for (const { line, values: v } of rows) {
      const label = v.tradeName;
      const nk = normalize(v.tradeName);
      const ice = v.ice.replace(/\s/g, "");
      if (nk && seenName.has(nk)) {
        out.errors.push({ line, label, messages: [`Fournisseur en double dans le fichier (déjà ligne ${seenName.get(nk)}).`] });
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
      const country = countryBy.get(normalize(v.country));
      if (v.country && !country) msgs.push(`Pays : « ${v.country} » inconnu.`);
      const currency = v.currency.toUpperCase();
      if (currency && !currencies.has(currency)) msgs.push(`Devise : ${v.currency} inconnue ou désactivée.`);
      const lang = LANG[normalize(v.docLanguage)];
      if (lang == null) msgs.push("Langue des documents : fr ou en.");
      const parsed = supplierInput.safeParse({ ...v, ice, country: country ?? (v.country ? "MA" : ""), currency, docLanguage: lang ?? "" });
      if (!parsed.success) msgs.push(...zodMessages(parsed.error, LABELS));
      if (msgs.length || !parsed.success) {
        out.errors.push({ line, label, messages: msgs });
        continue;
      }
      const data = parsed.data;
      const err = await inSavepoint(tx, async (sp) => {
        await sp.insert(schema.supplier).values({ id: randomUUID(), code: await nextSupplierCode(sp), ...data });
      });
      if (err) out.errors.push({ line, label, messages: [err] });
      else out.ready++;
    }
    return out;
  },
};
