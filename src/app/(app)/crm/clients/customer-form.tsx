import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm, Field, SelectField, TextAreaField } from "@/components/action-form";
import type { ActionState } from "@/lib/action-state";

type Customer = typeof schema.customer.$inferSelect;

export async function loadCustomerLists() {
  const [categories, users] = await Promise.all([
    db.select().from(schema.customerCategory).where(eq(schema.customerCategory.active, true)).orderBy(asc(schema.customerCategory.name)),
    db.select({ id: schema.user.id, name: schema.user.name }).from(schema.user).where(eq(schema.user.active, true)).orderBy(asc(schema.user.name)),
  ]);
  return { categories, users };
}

const n = (v: number | string | null | undefined) => (v == null ? "" : String(v));

export function CustomerForm({
  action,
  lists,
  c,
  disabled,
  submitLabel,
}: {
  action: (st: ActionState, f: FormData) => Promise<ActionState>;
  lists: Awaited<ReturnType<typeof loadCustomerLists>>;
  c?: Customer;
  disabled?: boolean;
  submitLabel?: string;
}) {
  return (
    <ActionForm action={action} submitLabel={submitLabel} noSubmit={disabled}>
      <fieldset disabled={disabled} className="flex flex-col gap-6">
        <section className="card grid gap-4 p-6 sm:grid-cols-2">
          <h2 className="text-lg font-medium sm:col-span-2">Identification</h2>
          <Field name="name" label="Nom ou raison sociale" defaultValue={c?.name} required />
          <SelectField name="categoryId" label="Catégorie" empty="Non classé" defaultValue={c?.categoryId ?? ""} options={lists.categories.map((x) => ({ value: x.id, label: `${x.name}${Number(x.discountPct) ? ` (remise ${Number(x.discountPct)} %)` : ""}` }))} />
          <Field name="sector" label="Secteur" defaultValue={c?.sector} />
          <SelectField name="salesRepId" label="Commercial responsable" empty="—" defaultValue={c?.salesRepId ?? ""} options={lists.users.map((u) => ({ value: u.id, label: u.name }))} />
          <Field name="city" label="Ville" defaultValue={c?.city} />
          <Field name="phone" label="Téléphone" defaultValue={c?.phone} type="tel" />
          <Field name="email" label="Email" defaultValue={c?.email} type="email" />
          <div className="sm:col-span-2">
            <TextAreaField name="address" label="Adresse" defaultValue={c?.address} rows={2} className="input min-h-16" />
          </div>
        </section>

        <section className="card grid gap-4 p-6 sm:grid-cols-2">
          <h2 className="text-lg font-medium sm:col-span-2">Contact principal</h2>
          <Field name="contactName" label="Nom" defaultValue={c?.contactName} />
          <Field name="contactRole" label="Fonction" defaultValue={c?.contactRole} />
        </section>

        <section className="card grid gap-4 p-6 sm:grid-cols-3">
          <h2 className="text-lg font-medium sm:col-span-3">Identifiants légaux</h2>
          <Field name="ice" label="ICE" defaultValue={c?.ice} inputMode="numeric" maxLength={15} hint="15 chiffres, pour une entreprise : il figure sur la facture." />
          <Field name="taxId" label="Identifiant fiscal (IF)" defaultValue={c?.taxId} inputMode="numeric" />
          <Field name="rc" label="Registre du commerce (RC)" defaultValue={c?.rc} />
        </section>

        <section className="card grid gap-4 p-6 sm:grid-cols-2">
          <h2 className="text-lg font-medium sm:col-span-2">Conditions commerciales</h2>
          <Field name="paymentTerms" label="Conditions de paiement" defaultValue={c?.paymentTerms} placeholder="ex. 30 % à la commande, solde à la livraison" />
          <Field name="paymentDays" label="Délai de paiement (jours)" defaultValue={n(c?.paymentDays)} inputMode="numeric" />
          <Field name="creditLimit" label="Plafond de crédit (MAD)" defaultValue={n(c?.creditLimit)} inputMode="decimal" hint="Alerte avant un nouveau devis si l'encours le dépasse." />
          <Field name="discountPct" label="Remise propre au client (%)" defaultValue={n(c?.discountPct)} inputMode="decimal" hint="Vide : la remise de la catégorie s'applique." />
        </section>

        <section className="card p-6">
          <TextAreaField name="notes" label="Notes internes (aucune donnée de patient)" defaultValue={c?.notes} />
        </section>
      </fieldset>
    </ActionForm>
  );
}
