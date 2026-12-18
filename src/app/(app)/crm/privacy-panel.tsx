import { ActionForm, Field } from "@/components/action-form";
import { anonymizeAction } from "./privacy-actions";
import type { PersonKind } from "@/lib/privacy";

/** Droits d'accès et d'effacement (loi 09-08), pour une fiche prospect ou client. */
export function PrivacyPanel({ kind, id, canExport, canErase }: { kind: PersonKind; id: string; canExport: boolean; canErase: boolean }) {
  if (!canExport && !canErase) return null;
  return (
    <details className="card p-5">
      <summary className="cursor-pointer font-medium">Données personnelles (loi 09-08)</summary>
      <div className="mt-3 flex flex-col gap-3 text-sm">
        {canExport && (
          <a href={`/api/donnees-personnelles/${kind}/${id}`} className="btn btn-ghost">
            Exporter les données (JSON)
          </a>
        )}
        {canErase && (
          <ActionForm action={anonymizeAction.bind(null, kind, id)} submitLabel="Anonymiser" confirm="Effacer les coordonnées de cette personne ? Cette action est définitive." className="flex flex-col gap-3">
            <p className="text-text-2">{kind === "customer" ? "Efface contact, téléphone, email, adresse et notes. La raison sociale et les identifiants fiscaux restent : les factures se conservent." : "Efface toutes les coordonnées et clôt le prospect."}</p>
            <Field name="why" label="Demande reçue" required hint="Date et canal de la demande" />
          </ActionForm>
        )}
      </div>
    </details>
  );
}
