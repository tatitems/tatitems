"use client";
import { startTransition, useActionState, useRef } from "react";
import type { ImportState } from "@/lib/import-types";

/**
 * Import Excel en deux temps : « Contrôler » vérifie tout le fichier sans rien enregistrer,
 * « Importer » enregistre, seulement si aucune ligne n'est en erreur.
 */
export function ImportPanel({
  action,
  templateHref,
  confirm,
}: {
  action: (prev: ImportState, data: FormData) => Promise<ImportState>;
  templateHref: string;
  confirm: string;
}) {
  const [state, formAction, pending] = useActionState(action, { ok: false } as ImportState);
  const ref = useRef<HTMLFormElement>(null);
  const r = state.report;

  const submit = (mode: "check" | "run") => {
    const form = ref.current;
    if (!form) return;
    if (!form.reportValidity()) return;
    if (mode === "run" && !window.confirm(confirm)) return;
    const data = new FormData(form);
    data.set("mode", mode);
    startTransition(() => formAction(data));
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="card flex flex-col gap-4 p-6">
        <ol className="list-decimal space-y-1 pl-5 text-sm text-text-2">
          <li>
            Téléchargez le{" "}
            <a href={templateHref} className="text-accent underline">
              modèle Excel
            </a>{" "}
            : la feuille « Mode d&apos;emploi » décrit chaque colonne.
          </li>
          <li>Remplissez-le, une ligne par élément, sans modifier la ligne des en-têtes.</li>
          <li>Contrôlez le fichier : chaque erreur est signalée avec son numéro de ligne, rien n&apos;est enregistré.</li>
          <li>Une fois le fichier sans erreur, importez-le. L&apos;import est tout ou rien.</li>
        </ol>
        <form ref={ref} onSubmit={(e) => e.preventDefault()} className="flex flex-wrap items-end gap-3">
          <label className="field min-w-[260px] flex-1">
            <span>Fichier Excel (.xlsx, 5 Mo au plus)</span>
            <input className="input" type="file" name="file" required accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" />
          </label>
          <button type="button" className="btn" disabled={pending} onClick={() => submit("check")}>
            {pending ? "Traitement…" : "Contrôler le fichier"}
          </button>
          <button type="button" className="btn btn-primary" disabled={pending || !(state.ok && r && !r.done && r.ready > 0)} onClick={() => submit("run")}>
            Importer
          </button>
        </form>
        {state.message && (
          <p role={state.ok ? "status" : "alert"} className={`text-sm ${state.ok ? "text-ok" : "text-err"}`}>
            {state.message}
          </p>
        )}
        {!r?.done && <p className="text-xs text-text-3">Le bouton Importer s&apos;active après un contrôle sans erreur du même fichier.</p>}
      </div>

      {r && (
        <section className="flex flex-col gap-4">
          <p className="text-sm">
            {r.total} ligne(s) lue(s) · <strong>{r.ready}</strong> {r.done ? "enregistrée(s)" : "prête(s)"} · {r.skipped.length} ignorée(s) · {r.errors.length} en erreur
          </p>
          {r.errors.length > 0 && (
            <div className="card overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th>Ligne</th>
                    <th>Élément</th>
                    <th>Erreurs</th>
                  </tr>
                </thead>
                <tbody>
                  {r.errors.map((e) => (
                    <tr key={e.line}>
                      <td className="font-mono text-sm">{e.line}</td>
                      <td className="text-text-2">{e.label || "—"}</td>
                      <td className="text-sm text-err">
                        {e.messages.map((m, i) => (
                          <span key={i} className="block">
                            {m}
                          </span>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {r.skipped.length > 0 && (
            <details className="card p-4">
              <summary className="cursor-pointer text-sm font-medium">Lignes ignorées ({r.skipped.length})</summary>
              <ul className="mt-3 space-y-1 text-sm text-text-2">
                {r.skipped.map((s) => (
                  <li key={s.line}>
                    Ligne {s.line} · {s.label} : {s.reason}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}
    </div>
  );
}
