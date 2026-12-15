import "server-only";
import type { ActionId, ModuleId } from "@/lib/permissions";
import type { Importer } from "./common";
import { productImporter } from "./products";
import { stockImporter } from "./stock";
import { supplierImporter } from "./suppliers";

export type ImportKind = "produits" | "fournisseurs" | "stock";

/** Droit exigé pour importer : la reprise du stock est réservée aux responsables (validation). */
export const IMPORTS: Record<ImportKind, { importer: Importer; module: ModuleId; action: ActionId; file: string }> = {
  produits: { importer: productImporter, module: "products", action: "create", file: "modele-produits.xlsx" },
  fournisseurs: { importer: supplierImporter, module: "purchases", action: "create", file: "modele-fournisseurs.xlsx" },
  stock: { importer: stockImporter, module: "stock", action: "validate", file: "modele-stock-initial.xlsx" },
};

export const isImportKind = (k: string): k is ImportKind => k in IMPORTS;
