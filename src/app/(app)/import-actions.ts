"use server";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { assertPermission } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { ImportFileError, readSheet } from "@/lib/excel";
import type { ImportState } from "@/lib/import-types";
import { IMPORTS, isImportKind } from "@/lib/imports";
import type { Outcome } from "@/lib/imports/common";

/** Sert à annuler la transaction d'un simple contrôle, ou d'un import qui contient des erreurs. */
class Rollback extends Error {
  constructor(readonly outcome: Outcome) {
    super("rollback");
  }
}

const MAX_SHOWN = 300;

/**
 * Contrôle ou import d'un fichier Excel. Le contrôle exécute réellement l'import puis l'annule :
 * il détecte donc les mêmes erreurs. L'import est tout ou rien : la moindre erreur n'enregistre aucune ligne.
 */
export async function runImport(kind: string, _: ImportState, form: FormData): Promise<ImportState> {
  try {
    if (!isImportKind(kind)) return { ok: false, message: "Import inconnu." };
    const def = IMPORTS[kind];
    const me = await assertPermission(def.module, def.action);
    const run = form.get("mode") === "run";
    const file = form.get("file");
    if (!(file instanceof File)) return { ok: false, message: "Choisissez un fichier Excel (.xlsx)." };
    const rows = await readSheet(file, await def.importer.columns(me));

    let outcome: Outcome;
    try {
      outcome = await db.transaction(async (tx) => {
        const o = await def.importer.run(tx, me, rows);
        if (!run || o.errors.length || !o.ready) throw new Rollback(o);
        await writeAudit(tx, me, {
          action: "import",
          entity: "import",
          entityId: kind,
          summary: `Import Excel ${def.importer.title.toLowerCase()} (${file.name.slice(0, 120)}) : ${o.ready} ligne(s) enregistrée(s), ${o.skipped.length} ignorée(s)`,
        });
        return o;
      });
    } catch (e) {
      if (!(e instanceof Rollback)) throw e;
      outcome = e.outcome;
    }

    const done = run && !outcome.errors.length && outcome.ready > 0;
    if (done) revalidatePath("/", "layout");
    const report = {
      done,
      total: rows.length,
      ready: outcome.ready,
      skipped: outcome.skipped.slice(0, MAX_SHOWN),
      errors: outcome.errors.slice(0, MAX_SHOWN),
    };
    const n = outcome.errors.length;
    const message = n
      ? `${n} ligne(s) en erreur : rien n'a été enregistré. Corrigez le fichier puis recommencez.${n > MAX_SHOWN ? ` (${MAX_SHOWN} premières affichées)` : ""}`
      : !outcome.ready
        ? "Aucune ligne nouvelle à enregistrer."
        : done
          ? `Import terminé : ${outcome.ready} ligne(s) enregistrée(s).`
          : `Fichier correct : ${outcome.ready} ligne(s) prête(s) à importer.`;
    return { ok: !n, message, report };
  } catch (e) {
    if (e instanceof ImportFileError) return { ok: false, message: e.message };
    return { ok: false, message: e instanceof Error ? e.message : "Une erreur est survenue." };
  }
}
