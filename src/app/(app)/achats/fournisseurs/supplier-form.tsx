import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm, Field, SelectField, TextAreaField } from "@/components/action-form";
import type { ActionState } from "@/lib/action-state";
import { COUNTRIES } from "@/lib/countries";

type Supplier = typeof schema.supplier.$inferSelect;

export async function loadCurrencies() {
  const rows = await db.select().from(schema.currency).where(eq(schema.currency.active, true)).orderBy(asc(schema.currency.code));
  return rows.map((c) => ({ value: c.code, label: `${c.code} – ${c.name}` }));
}

const countries = COUNTRIES.map((c) => ({ value: c.code, label: c.name }));
const n = (v: number | null | undefined) => (v == null ? "" : String(v));

export function SupplierForm({
  action,
  currencies,
  s,
  disabled,
  submitLabel,
}: {
  action: (st: ActionState, f: FormData) => Promise<ActionState>;
  currencies: { value: string; label: string }[];
  s?: Supplier;
  disabled?: boolean;
  submitLabel?: string;
}) {
  return (
    <ActionForm action={action} submitLabel={submitLabel} noSubmit={disabled}>
      <fieldset disabled={disabled} className="flex flex-col gap-6">
        <section className="card grid gap-4 p-6 sm:grid-cols-2">
          <h2 className="text-lg font-medium sm:col-span-2">Identification</h2>
          <Field name="tradeName" label="Nom commercial" defaultValue={s?.tradeName} required />
          <Field name="legalName" label="Raison sociale" defaultValue={s?.legalName} />
          <SelectField name="country" label="Pays" options={countries} defaultValue={s?.country ?? "MA"} required />
          <Field name="city" label="Ville" defaultValue={s?.city} />
          <div className="sm:col-span-2">
            <TextAreaField name="address" label="Adresse" defaultValue={s?.address} rows={2} className="input min-h-16" />
          </div>
          <Field name="phone" label="Téléphone" defaultValue={s?.phone} type="tel" />
          <Field name="email" label="Email" defaultValue={s?.email} type="email" />
          <Field name="website" label="Site web" defaultValue={s?.website} />
        </section>

        <section className="card grid gap-4 p-6 sm:grid-cols-3">
          <h2 className="text-lg font-medium sm:col-span-3">Contact commercial</h2>
          <Field name="contactName" label="Nom" defaultValue={s?.contactName} />
          <Field name="contactPhone" label="Téléphone" defaultValue={s?.contactPhone} type="tel" />
          <Field name="contactEmail" label="Email" defaultValue={s?.contactEmail} type="email" />
        </section>

        <section className="card grid gap-4 p-6 sm:grid-cols-3">
          <h2 className="text-lg font-medium sm:col-span-3">Identifiants légaux (fournisseur marocain)</h2>
          <Field name="ice" label="ICE" defaultValue={s?.ice} inputMode="numeric" maxLength={15} hint="15 chiffres" />
          <Field name="taxId" label="Identifiant fiscal (IF)" defaultValue={s?.taxId} inputMode="numeric" />
          <Field name="rc" label="Registre du commerce (RC)" defaultValue={s?.rc} />
        </section>

        <section className="card grid gap-4 p-6 sm:grid-cols-2">
          <h2 className="text-lg font-medium sm:col-span-2">Conditions commerciales</h2>
          <SelectField name="currency" label="Devise" options={currencies} defaultValue={s?.currency ?? "MAD"} required />
          <SelectField
            name="docLanguage"
            label="Langue des documents envoyés"
            options={[
              { value: "fr", label: "Français" },
              { value: "en", label: "Anglais" },
            ]}
            empty="Automatique (français au Maroc, anglais ailleurs)"
            defaultValue={s?.docLanguage ?? ""}
          />
          <Field name="paymentTerms" label="Conditions de paiement" defaultValue={s?.paymentTerms} placeholder="ex. 30 % à la commande, solde avant expédition" />
          <Field name="paymentDays" label="Délai de paiement (jours)" defaultValue={n(s?.paymentDays)} inputMode="numeric" />
          <Field name="leadTimeDays" label="Délai de livraison habituel (jours)" defaultValue={n(s?.leadTimeDays)} inputMode="numeric" />
        </section>

        <section className="card grid gap-4 p-6 sm:grid-cols-3">
          <h2 className="text-lg font-medium sm:col-span-3">Coordonnées bancaires</h2>
          <Field name="bankName" label="Banque" defaultValue={s?.bankName} />
          <Field name="iban" label="IBAN ou RIB" defaultValue={s?.iban} hint="Clé de contrôle vérifiée" className="input font-mono" />
          <Field name="swift" label="SWIFT / BIC" defaultValue={s?.swift} className="input font-mono" />
        </section>

        <section className="card p-6">
          <TextAreaField name="notes" label="Notes internes" defaultValue={s?.notes} />
        </section>
      </fieldset>
    </ActionForm>
  );
}
