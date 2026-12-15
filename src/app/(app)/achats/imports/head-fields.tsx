import { Field, SelectField, TextAreaField } from "@/components/action-form";
import { METHOD_LABELS } from "@/lib/landed-cost-types";

type Head = { label: string; customsNumber: string; customsDate: string | null; method: string; notes: string };

/** Champs d'en-tête d'un dossier d'import, communs à la création et à la modification. */
export function HeadFields({ v }: { v?: Head }) {
  return (
    <>
      <Field name="label" label="Libellé" defaultValue={v?.label} placeholder="ex. Arrivage CPMH janvier" required maxLength={120} />
      <Field name="customsNumber" label="N° de déclaration en douane (DUM)" defaultValue={v?.customsNumber} maxLength={60} />
      <Field name="customsDate" label="Date de la déclaration" type="date" defaultValue={v?.customsDate ?? ""} />
      <SelectField name="method" label="Répartition des frais" defaultValue={v?.method ?? "value"} options={Object.entries(METHOD_LABELS).map(([value, label]) => ({ value, label }))} />
      <div className="sm:col-span-2">
        <TextAreaField name="notes" label="Note" rows={2} defaultValue={v?.notes} maxLength={2000} />
      </div>
    </>
  );
}
