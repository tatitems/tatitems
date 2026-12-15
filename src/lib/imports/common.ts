import "server-only";
import type { ZodError } from "zod";
import type { Tx } from "@/db";
import type { CurrentUser } from "@/lib/authz";
import type { Column, SheetRow } from "@/lib/excel";
import type { ImportReport } from "@/lib/import-types";

/** Résultat d'un import sur les lignes du fichier, avant clôture (enregistrement ou annulation). */
export type Outcome = Omit<ImportReport, "done" | "total">;

export type Importer = {
  /** Nom du modèle (feuille et fichier). */
  title: string;
  columns: (me: CurrentUser) => Promise<Column[]>;
  /**
   * Traite toutes les lignes dans la transaction. Chaque ligne passe dans un point de sauvegarde :
   * une ligne en erreur n'empêche pas de contrôler les suivantes.
   */
  run: (tx: Tx, me: CurrentUser, rows: SheetRow[]) => Promise<Outcome>;
};

/** Message d'erreur Zod rattaché au libellé de la colonne Excel. */
export function zodMessages(err: ZodError, labels: Record<string, string>) {
  return err.issues.map((i) => {
    const k = String(i.path[0] ?? "");
    return labels[k] ? `${labels[k]} : ${i.message}` : i.message;
  });
}

/** Exécute le traitement d'une ligne dans un point de sauvegarde ; renvoie le message d'erreur éventuel. */
export async function inSavepoint(tx: Tx, fn: (sp: Tx) => Promise<void>): Promise<string | null> {
  try {
    await tx.transaction(fn);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : "Erreur inconnue.";
  }
}
