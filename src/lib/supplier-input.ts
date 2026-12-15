import { desc, like } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { isCountry, isValidIban, isValidRib } from "@/lib/countries";

/** Règles de saisie d'un fournisseur, communes au formulaire et à l'import Excel. */
const txt = (max: number) => z.string().trim().max(max, `${max} caractères au plus.`);
const optInt = (max: number) =>
  z
    .string()
    .trim()
    .transform((v) => (v === "" ? null : Number(v)))
    .pipe(z.number({ error: "Nombre entier attendu." }).int("Nombre entier attendu.").min(0).max(max).nullable());
const optEmail = z.union([z.literal(""), z.email("Email invalide.").max(160)]);

export const supplierInput = z
  .object({
    tradeName: z.string().trim().min(2, "Nom commercial obligatoire.").max(160),
    legalName: txt(200),
    country: z.string().refine(isCountry, "Pays inconnu."),
    address: txt(500),
    city: txt(100),
    phone: txt(40),
    email: optEmail,
    website: txt(200),
    contactName: txt(120),
    contactPhone: txt(40),
    contactEmail: optEmail,
    ice: z.string().trim().regex(/^(\d{15})?$/, "L'ICE compte 15 chiffres."),
    taxId: z.string().trim().regex(/^\d{0,10}$/, "L'IF ne contient que des chiffres."),
    rc: txt(40),
    paymentTerms: txt(300),
    paymentDays: optInt(365),
    currency: z.string().min(3, "Devise obligatoire."),
    bankName: txt(120),
    iban: z
      .string()
      .transform((v) => v.replace(/\s/g, "").toUpperCase())
      .refine((v) => v === "" || isValidIban(v) || isValidRib(v), "IBAN ou RIB invalide (clé de contrôle fausse)."),
    swift: z
      .string()
      .transform((v) => v.replace(/\s/g, "").toUpperCase())
      .refine((v) => v === "" || /^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(v), "Code SWIFT/BIC : 8 ou 11 caractères."),
    docLanguage: z.enum(["", "fr", "en"]),
    leadTimeDays: optInt(730),
    notes: txt(5000),
  })
  .transform((s) => ({ ...s, docLanguage: s.docLanguage || (s.country === "MA" ? "fr" : "en") }));

export const SUPPLIER_FIELDS = Object.keys(supplierInput.in.shape) as (keyof typeof supplierInput.in.shape)[];

export async function nextSupplierCode(tx: Pick<typeof db, "select">) {
  const [last] = await tx
    .select({ code: schema.supplier.code })
    .from(schema.supplier)
    .where(like(schema.supplier.code, "FRS-%"))
    .orderBy(desc(schema.supplier.code))
    .limit(1);
  const n = last ? Number(last.code.slice(4)) + 1 : 1;
  return `FRS-${String(n).padStart(4, "0")}`;
}

