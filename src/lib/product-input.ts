import { z } from "zod";

/** Règles de saisie d'un produit, communes au formulaire et à l'import Excel. */
const dec = (scale: number, msg = "Nombre invalide.") =>
  z
    .string()
    .trim()
    .transform((v) => v.replace(/\s/g, "").replace(",", "."))
    .pipe(z.string().regex(new RegExp(`^\\d+(\\.\\d{1,${scale}})?$`), msg));
const optDec = (scale: number) =>
  z
    .string()
    .trim()
    .transform((v) => v.replace(/\s/g, "").replace(",", "."))
    .pipe(z.union([z.literal(""), z.string().regex(new RegExp(`^\\d+(\\.\\d{1,${scale}})?$`), "Nombre invalide.")]))
    .transform((v) => (v === "" ? null : v));
const optId = z
  .string()
  .trim()
  .transform((v) => (v === "" ? null : Number(v)))
  .pipe(z.number().int().positive().nullable());

export const productInput = z
  .object({
    reference: z
      .string()
      .trim()
      .min(1, "Référence obligatoire.")
      .max(40)
      .regex(/^[A-Za-z0-9._\-/]+$/, "Lettres, chiffres et . _ - / seulement, sans espace."),
    designation: z.string().trim().min(2, "Désignation obligatoire.").max(200),
    categoryId: optId,
    brandId: optId,
    manufacturerRef: z.string().trim().max(80),
    description: z.string().trim().max(5000),
    barcode: z.string().trim().max(40).regex(/^[A-Za-z0-9-]*$/, "Chiffres ou lettres seulement."),
    unitCode: z.string().min(1, "Unité obligatoire."),
    purchasePrice: optDec(4),
    salePrice: dec(2, "Prix de vente invalide."),
    taxRateId: z.string().min(1, "Taux de TVA obligatoire."),
    minStock: dec(3),
    maxStock: optDec(3),
    defaultWarehouse: z.string().transform((v) => (v === "" ? null : v)),
    defaultLocation: z.string().trim().max(80),
    tracking: z.enum(["none", "lot", "serial"]),
    expiryManaged: z.boolean(),
    customMade: z.boolean(),
    isKit: z.boolean(),
    regNumber: z.string().trim().max(80),
    regDate: z.union([z.literal(""), z.iso.date("Date invalide.")]).transform((v) => (v === "" ? null : v)),
  })
  .refine((p) => p.maxStock == null || Number(p.maxStock) >= Number(p.minStock), { path: ["maxStock"], message: "Le stock maximum doit dépasser le minimum." })
  .refine((p) => !p.expiryManaged || p.tracking !== "none", { path: ["expiryManaged"], message: "La péremption se suit par lot ou par numéro de série." })
  .refine((p) => !p.isKit || p.tracking === "none", { path: ["tracking"], message: "Un kit n'a pas de suivi propre : ses composants sont suivis." });

