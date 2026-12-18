import { desc, like } from "drizzle-orm";
import { z } from "zod";
import type { db } from "@/db";
import * as schema from "@/db/schema";

/** Règles de saisie d'un client, communes au formulaire et à l'import Excel. */
const txt = (max: number) => z.string().trim().max(max, `${max} caractères au plus.`);
const num = (max: number, what: string) =>
  z
    .string()
    .trim()
    .transform((v) => v.replace(/\s/g, "").replace(",", "."))
    .transform((v) => (v === "" ? null : Number(v)))
    .pipe(z.number({ error: `${what} : nombre attendu.` }).min(0, `${what} : positif attendu.`).max(max, `${what} : trop grand.`).nullable());
const optEmail = z.union([z.literal(""), z.email("Email invalide.").max(160)]);

export const customerInput = z.object({
  name: z.string().trim().min(2, "Nom ou raison sociale obligatoire.").max(200),
  categoryId: z
    .string()
    .trim()
    .transform((v) => (v === "" ? null : Number(v)))
    .pipe(z.number().int().positive().nullable()),
  sector: txt(120),
  ice: z.string().trim().regex(/^(\d{15})?$/, "L'ICE compte 15 chiffres."),
  taxId: z.string().trim().regex(/^\d{0,10}$/, "L'IF ne contient que des chiffres."),
  rc: txt(40),
  address: txt(500),
  city: txt(100),
  phone: txt(40),
  email: optEmail,
  contactName: txt(120),
  contactRole: txt(120),
  salesRepId: z.string().trim().max(80).transform((v) => v || null),
  paymentTerms: txt(300),
  paymentDays: num(365, "Délai de paiement").pipe(z.number().int("Nombre entier attendu.").nullable()),
  creditLimit: num(1e11, "Plafond de crédit"),
  discountPct: num(100, "Remise"),
  notes: txt(5000),
});

export const CUSTOMER_FIELDS = Object.keys(customerInput.shape) as (keyof typeof customerInput.shape)[];

export async function nextCustomerCode(tx: Pick<typeof db, "select">) {
  const [last] = await tx.select({ code: schema.customer.code }).from(schema.customer).where(like(schema.customer.code, "CLI-%")).orderBy(desc(schema.customer.code)).limit(1);
  const n = last ? Number(last.code.slice(4)) + 1 : 1;
  return `CLI-${String(n).padStart(4, "0")}`;
}
