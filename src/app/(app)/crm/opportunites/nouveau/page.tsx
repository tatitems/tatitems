import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm, Field, SelectField } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/authz";
import { saveOpportunity } from "../../prospects/actions";

export const metadata: Metadata = { title: "Nouvelle opportunité" };

export default async function NewOpportunityPage({ searchParams }: PageProps<"/crm/opportunites/nouveau">) {
  await requirePermission("crm", "create");
  const sp = await searchParams;
  const prospectId = typeof sp.prospect === "string" && Number.isInteger(Number(sp.prospect)) ? Number(sp.prospect) : null;
  const customerId = typeof sp.client === "string" ? sp.client : null;
  let who = "";
  if (prospectId) {
    const [p] = await db.select().from(schema.prospect).where(eq(schema.prospect.id, prospectId));
    if (!p || p.status !== "open") notFound();
    who = p.establishment || p.name;
  } else if (customerId) {
    const [c] = await db.select().from(schema.customer).where(eq(schema.customer.id, customerId));
    if (!c) notFound();
    who = c.name;
  } else notFound();
  const users = await db.select({ id: schema.user.id, name: schema.user.name }).from(schema.user).where(eq(schema.user.active, true)).orderBy(asc(schema.user.name));
  return (
    <>
      <PageHeader
        eyebrow="CRM"
        title={`Nouvelle opportunité : ${who}`}
        description="Elle démarre à l'étape « Nouveau prospect » ; la probabilité suit l'étape sauf si vous la fixez."
        actions={
          <Link href={prospectId ? `/crm/prospects/${prospectId}` : `/crm/clients/${customerId}`} className="btn btn-ghost">
            Retour
          </Link>
        }
      />
      <ActionForm action={saveOpportunity.bind(null, { prospectId, customerId: prospectId ? null : customerId })} submitLabel="Créer l'opportunité">
        <section className="card grid gap-4 p-6 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Field name="title" label="Titre" required maxLength={200} placeholder="ex. Machine ozone pour le cabinet" />
          </div>
          <Field name="amount" label="Montant estimé (MAD)" inputMode="decimal" defaultValue="0" required />
          <Field name="probability" label="Probabilité (%)" inputMode="numeric" hint="Facultatif" />
          <Field name="expectedClose" label="Clôture prévue" type="date" />
          <SelectField name="salesRepId" label="Commercial" empty="—" options={users.map((u) => ({ value: u.id, label: u.name }))} />
          <div className="sm:col-span-2">
            <Field name="products" label="Produits" maxLength={500} />
          </div>
        </section>
      </ActionForm>
    </>
  );
}
