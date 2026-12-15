import { Field, SelectField, TextAreaField } from "@/components/action-form";
import type { ExpenseFormData } from "./form-data";

type Values = {
  label: string;
  categoryId: number;
  payee: string;
  supplierId: string | null;
  expenseDate: string;
  dueDate: string | null;
  amountHt: string;
  taxAmount: string;
  paymentMethod: string | null;
  responsibleId: string | null;
  comment: string;
};

/** Champs de la fiche de charge (SFD 8), communs à la création et à la modification. */
export function ExpenseFields({ data, v, today, meId }: { data: ExpenseFormData; v?: Values; today: string; meId: string }) {
  return (
    <>
      <div className="sm:col-span-2">
        <Field name="label" label="Intitulé" defaultValue={v?.label} required maxLength={160} />
      </div>
      <SelectField name="categoryId" label="Catégorie" empty="Choisir…" defaultValue={v?.categoryId} options={data.categories.map((c) => ({ value: c.id, label: c.name }))} required />
      <SelectField name="supplierId" label="Fournisseur (s'il est dans la base)" empty="—" defaultValue={v?.supplierId ?? ""} options={data.suppliers.map((s) => ({ value: s.id, label: s.name }))} />
      <Field name="payee" label="Bénéficiaire (sinon)" defaultValue={v?.payee} maxLength={160} placeholder="propriétaire, opérateur, administration…" />
      <Field name="expenseDate" label="Date de dépense" type="date" defaultValue={v?.expenseDate ?? today} max={today} required />
      <Field name="dueDate" label="Échéance" type="date" defaultValue={v?.dueDate ?? ""} />
      <Field name="amountHt" label="Montant HT (MAD)" inputMode="decimal" defaultValue={v?.amountHt} required />
      <Field name="taxAmount" label="TVA (MAD)" inputMode="decimal" defaultValue={v?.taxAmount ?? "0"} hint="Le TTC est calculé : HT + TVA." />
      <SelectField name="paymentMethod" label="Moyen de paiement prévu" empty="—" defaultValue={v?.paymentMethod ?? ""} options={data.methods.map((m) => ({ value: m.code, label: m.label }))} />
      <SelectField name="responsibleId" label="Responsable" defaultValue={v?.responsibleId ?? meId} options={data.users.map((u) => ({ value: u.id, label: u.name }))} />
      <label className="field">
        <span>Justificatif (facture ou reçu, PDF ou image)</span>
        <input type="file" name="file" accept="application/pdf,image/jpeg,image/png,image/webp" className="text-sm" />
      </label>
      <div className="sm:col-span-2 xl:col-span-3">
        <TextAreaField name="comment" label="Commentaire" rows={2} defaultValue={v?.comment} maxLength={2000} />
      </div>
    </>
  );
}
