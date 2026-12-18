import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm, Field } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { isClosed, STAGE_ORDER, STAGES, weighted, type Stage } from "@/lib/crm";
import { formatDate, formatDateTime } from "@/lib/format";
import { formatMad } from "@/lib/pricing";
import { ActivityList } from "../../activites/activity-list";
import { moveOpportunityAction } from "../../prospects/actions";

export const metadata: Metadata = { title: "Opportunité" };

export default async function OpportunityPage({ params }: PageProps<"/crm/opportunites/[id]">) {
  const me = await requirePermission("crm", "view");
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const [row] = await db
    .select({ o: schema.opportunity, prospect: schema.prospect, customer: schema.customer })
    .from(schema.opportunity)
    .leftJoin(schema.prospect, eq(schema.prospect.id, schema.opportunity.prospectId))
    .leftJoin(schema.customer, eq(schema.customer.id, schema.opportunity.customerId))
    .where(eq(schema.opportunity.id, id));
  if (!row) notFound();
  const { o, prospect, customer } = row;
  const stage = o.stage as Stage;
  const done = isClosed(stage);
  const history = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.entity, "opportunity"), eq(schema.auditLog.entityId, String(id)))).orderBy(desc(schema.auditLog.at)).limit(30);
  return (
    <>
      <PageHeader
        eyebrow="Opportunité"
        title={o.title}
        description={
          <>
            {customer ? (
              <Link href={`/crm/clients/${customer.id}`} className="hover:text-accent">
                {customer.name}
              </Link>
            ) : (
              prospect && (
                <Link href={`/crm/prospects/${prospect.id}`} className="hover:text-accent">
                  {prospect.establishment || prospect.name}
                </Link>
              )
            )}{" "}
            · <span className={`badge ${stage === "won" ? "badge-ok" : stage === "lost" ? "" : "badge-accent"}`}>{STAGES[stage].label}</span>
          </>
        }
        actions={
          <Link href="/crm/opportunites" className="btn btn-ghost">
            Retour
          </Link>
        }
      />
      <div className="grid gap-6 xl:grid-cols-[1fr_320px]">
        <dl className="card grid h-fit gap-x-8 gap-y-3 p-6 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-text-3">Montant estimé</dt>
            <dd className="text-base font-medium">{formatMad(o.amount)}</dd>
          </div>
          <div>
            <dt className="text-text-3">Probabilité</dt>
            <dd>
              {o.probability} % · pondéré {formatMad(weighted(Number(o.amount), o.probability))}
            </dd>
          </div>
          <div>
            <dt className="text-text-3">Clôture prévue</dt>
            <dd>{o.expectedClose ? formatDate(o.expectedClose) : "—"}</dd>
          </div>
          <div className="sm:col-span-3">
            <dt className="text-text-3">Produits</dt>
            <dd>{o.products || "—"}</dd>
          </div>
          {o.lostReason && (
            <div className="sm:col-span-3">
              <dt className="text-text-3">Motif de perte</dt>
              <dd>{o.lostReason}</dd>
            </div>
          )}
          {stage === "won" && customer && can(me, "sales", "create") && (
            <div className="sm:col-span-3">
              <Link href={`/ventes/devis/nouveau?client=${customer.id}`} className="btn btn-ghost">
                Créer le devis
              </Link>
            </div>
          )}
        </dl>
        <aside className="flex flex-col gap-6">
          <ActivityList where={eq(schema.activity.opportunityId, id)} newHref={can(me, "crm", "create") ? `/crm/activites/nouveau?opportunite=${id}` : null} />
          {!done && can(me, "crm", "edit") && (
            <section className="card p-5">
              <h2 className="mb-3 font-medium">Changer d&apos;étape</h2>
              <div className="flex flex-col gap-3">
                {STAGE_ORDER.filter((s) => s !== stage && s !== "lost").map((s) => (
                  <ActionForm key={s} action={moveOpportunityAction.bind(null, id, s)} submitLabel={STAGES[s].label} className="flex flex-col gap-3">
                    {null}
                  </ActionForm>
                ))}
              </div>
              <details className="mt-4">
                <summary className="cursor-pointer text-sm">Marquer perdue</summary>
                <ActionForm action={moveOpportunityAction.bind(null, id, "lost")} submitLabel="Perdue" confirm="Marquer cette opportunité perdue ?" className="mt-3 flex flex-col gap-3">
                  <Field name="why" label="Motif de perte" required />
                </ActionForm>
              </details>
            </section>
          )}
          <section className="card p-5">
            <h2 className="mb-3 font-medium">Historique</h2>
            <ul className="flex flex-col gap-3 text-sm">
              {history.map((h) => (
                <li key={h.id}>
                  <span className="block text-xs text-text-3">
                    {formatDateTime(h.at)} · {h.userName}
                  </span>
                  {h.summary}
                </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>
    </>
  );
}
