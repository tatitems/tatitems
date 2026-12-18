import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm, CheckField, Field, SelectField, TextAreaField } from "@/components/action-form";
import { todayMorocco } from "@/lib/lots";
import { saveProspect } from "./actions";

type Prospect = typeof schema.prospect.$inferSelect;

export async function ProspectForm({ p }: { p?: Prospect }) {
  const users = await db.select({ id: schema.user.id, name: schema.user.name }).from(schema.user).where(eq(schema.user.active, true)).orderBy(asc(schema.user.name));
  const today = todayMorocco();
  return (
    <ActionForm action={saveProspect.bind(null, p?.id ?? null)} submitLabel={p ? "Enregistrer" : "Créer le prospect"}>
      <section className="card grid gap-4 p-6 sm:grid-cols-2">
        <Field name="name" label="Nom du contact" defaultValue={p?.name} required maxLength={120} />
        <Field name="establishment" label="Établissement" defaultValue={p?.establishment} maxLength={200} />
        <Field name="phone" label="Téléphone" defaultValue={p?.phone} maxLength={40} />
        <Field name="email" label="Email" type="email" defaultValue={p?.email} maxLength={160} />
        <Field name="city" label="Ville" defaultValue={p?.city} maxLength={100} />
        <Field name="source" label="Source" defaultValue={p?.source} maxLength={120} placeholder="site, salon, recommandation, appel…" />
        <div className="sm:col-span-2">
          <TextAreaField name="need" label="Besoin" rows={2} defaultValue={p?.need} maxLength={2000} />
          <p className="mt-1 text-xs text-text-3">Décrivez le matériel recherché. Aucune donnée de patient.</p>
        </div>
        <Field name="products" label="Produits recherchés" defaultValue={p?.products} maxLength={500} />
        <SelectField name="salesRepId" label="Commercial responsable" empty="—" defaultValue={p?.salesRepId ?? ""} options={users.map((u) => ({ value: u.id, label: u.name }))} />
        <Field name="nextAction" label="Prochaine action" defaultValue={p?.nextAction} maxLength={300} />
        <Field name="nextActionDate" label="Date de la prochaine action" type="date" defaultValue={p?.nextActionDate ?? ""} />
        <Field name="consentDate" label="Date du consentement" type="date" max={today} defaultValue={p?.consentDate ?? ""} hint="Prospect venu du site ou d'un salon (loi 09-08)" />
        <Field name="consentNote" label="Preuve du consentement" defaultValue={p?.consentNote} maxLength={300} placeholder="formulaire du site, fiche de salon…" />
        <div className="sm:col-span-2">
          <CheckField name="force" label="Enregistrer malgré un doublon éventuel (même téléphone ou même email)" />
        </div>
      </section>
    </ActionForm>
  );
}
