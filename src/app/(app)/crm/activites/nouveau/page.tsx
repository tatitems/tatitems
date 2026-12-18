import type { Metadata } from "next";
import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm, Field, SelectField, TextAreaField } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/authz";
import { ACTIVITY_TYPE } from "@/lib/crm";
import { todayMorocco } from "@/lib/lots";
import { saveActivity } from "../actions";

export const metadata: Metadata = { title: "Nouvelle activité" };

export default async function NewActivityPage({ searchParams }: PageProps<"/crm/activites/nouveau">) {
  const me = await requirePermission("crm", "create");
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : null);
  const prospectId = Number.isInteger(Number(one("prospect"))) && one("prospect") ? Number(one("prospect")) : null;
  const opportunityId = Number.isInteger(Number(one("opportunite"))) && one("opportunite") ? Number(one("opportunite")) : null;
  const customerId = one("client");
  let who = "";
  let back = "/crm/activites";
  if (prospectId) {
    const [p] = await db.select().from(schema.prospect).where(eq(schema.prospect.id, prospectId));
    who = p ? `prospect ${p.establishment || p.name}` : "";
    back = `/crm/prospects/${prospectId}`;
  } else if (customerId) {
    const [c] = await db.select().from(schema.customer).where(eq(schema.customer.id, customerId));
    who = c ? `client ${c.name}` : "";
    back = `/crm/clients/${customerId}`;
  } else if (opportunityId) {
    const [o] = await db.select().from(schema.opportunity).where(eq(schema.opportunity.id, opportunityId));
    who = o ? `opportunité ${o.title}` : "";
    back = `/crm/opportunites/${opportunityId}`;
  }
  const users = await db.select({ id: schema.user.id, name: schema.user.name }).from(schema.user).where(eq(schema.user.active, true)).orderBy(asc(schema.user.name));
  return (
    <>
      <PageHeader
        eyebrow="CRM"
        title="Nouvelle activité"
        description={who ? `Pour le ${who}.` : "Activité libre, rattachée à personne."}
        actions={
          <Link href={back} className="btn btn-ghost">
            Retour
          </Link>
        }
      />
      <ActionForm action={saveActivity.bind(null, { prospectId, customerId: prospectId ? null : customerId, opportunityId: prospectId || customerId ? null : opportunityId, back })} submitLabel="Ajouter l'activité">
        <section className="card grid gap-4 p-6 sm:grid-cols-2">
          <SelectField name="type" label="Type" options={Object.entries(ACTIVITY_TYPE).map(([value, label]) => ({ value, label }))} required />
          <Field name="dueDate" label="Date prévue (rappel)" type="date" defaultValue={todayMorocco()} required />
          <div className="sm:col-span-2">
            <Field name="subject" label="Sujet" required maxLength={200} placeholder="ex. Rappeler pour le devis" />
          </div>
          <div className="sm:col-span-2">
            <TextAreaField name="notes" label="Notes" rows={3} maxLength={2000} />
            <p className="mt-1 text-xs text-text-3">Aucune donnée de patient.</p>
          </div>
          <SelectField name="assignedToId" label="Responsable" defaultValue={me.id} empty="—" options={users.map((u) => ({ value: u.id, label: u.name }))} />
        </section>
      </ActionForm>
    </>
  );
}
