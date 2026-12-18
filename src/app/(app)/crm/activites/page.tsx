import type { Metadata } from "next";
import Link from "next/link";
import { and, asc, desc, eq, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { ACTIVITY_TYPE, activityState, type ActivityType } from "@/lib/crm";
import { formatDate } from "@/lib/format";
import { todayMorocco } from "@/lib/lots";
import { cancelActivity, doneActivity } from "./actions";

export const metadata: Metadata = { title: "Activités" };
const TABS: [string, string][] = [["a-venir", "À venir"], ["retard", "En retard"], ["faites", "Faites"]];

export default async function ActivitiesPage({ searchParams }: PageProps<"/crm/activites">) {
  const me = await requirePermission("crm", "view");
  const sp = await searchParams;
  const vue = typeof sp.vue === "string" && TABS.some(([k]) => k === sp.vue) ? sp.vue : "a-venir";
  const mine = sp.mes === "1";
  const today = todayMorocco();
  const where: SQL[] = [];
  if (vue === "faites") where.push(eq(schema.activity.status, "done"));
  else where.push(eq(schema.activity.status, "open"));
  if (mine) where.push(eq(schema.activity.assignedToId, me.id));
  const rows = await db
    .select({ a: schema.activity, who: schema.user.name, prospect: schema.prospect.establishment, prospectName: schema.prospect.name, customer: schema.customer.name, opp: schema.opportunity.title })
    .from(schema.activity)
    .leftJoin(schema.user, eq(schema.user.id, schema.activity.assignedToId))
    .leftJoin(schema.prospect, eq(schema.prospect.id, schema.activity.prospectId))
    .leftJoin(schema.customer, eq(schema.customer.id, schema.activity.customerId))
    .leftJoin(schema.opportunity, eq(schema.opportunity.id, schema.activity.opportunityId))
    .where(and(...where))
    .orderBy(vue === "faites" ? desc(schema.activity.doneAt) : asc(schema.activity.dueDate), asc(schema.activity.id))
    .limit(200);
  const list = vue === "retard" ? rows.filter(({ a }) => activityState(a, today) === "overdue") : vue === "a-venir" ? rows.filter(({ a }) => activityState(a, today) !== "overdue") : rows;
  const edit = can(me, "crm", "edit");
  const href = (v: string, m: boolean) => `/crm/activites?${new URLSearchParams({ ...(v !== "a-venir" && { vue: v }), ...(m && { mes: "1" }) })}`;
  return (
    <>
      <PageHeader
        eyebrow="CRM"
        title="Activités"
        description="Appels, emails, rendez-vous, visites, relances, notes et tâches, avec leur rappel. Depuis une fiche prospect, client ou opportunité, on ajoute l'activité déjà rattachée."
        actions={
          can(me, "crm", "create") && (
            <Link href="/crm/activites/nouveau" className="btn btn-primary">
              Nouvelle activité
            </Link>
          )
        }
      />
      <nav className="mb-4 flex flex-wrap gap-2">
        {TABS.map(([k, label]) => (
          <Link key={k} href={href(k, mine)} className={`btn ${vue === k ? "btn-primary" : "btn-ghost"}`}>
            {label}
          </Link>
        ))}
        <Link href={href(vue, !mine)} className={`btn ${mine ? "btn-primary" : "btn-ghost"}`}>
          Les miennes
        </Link>
      </nav>
      <div className="card overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Type</th>
              <th>Sujet</th>
              <th>Concerne</th>
              <th>Responsable</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.length === 0 && (
              <tr>
                <td colSpan={6} className="text-text-3">
                  Aucune activité.
                </td>
              </tr>
            )}
            {list.map(({ a, who, prospect, prospectName, customer, opp }) => {
              const st = activityState(a, today);
              return (
                <tr key={a.id}>
                  <td className={`whitespace-nowrap ${st === "overdue" ? "text-err" : st === "today" ? "font-medium" : "text-text-2"}`}>{formatDate(a.dueDate)}</td>
                  <td>{ACTIVITY_TYPE[a.type as ActivityType] ?? a.type}</td>
                  <td>
                    {a.subject}
                    {a.notes && <span className="block max-w-[320px] truncate text-xs text-text-3">{a.notes}</span>}
                  </td>
                  <td className="text-text-2">
                    {a.prospectId ? (
                      <Link href={`/crm/prospects/${a.prospectId}`} className="hover:text-accent">
                        {prospect || prospectName}
                      </Link>
                    ) : a.customerId ? (
                      <Link href={`/crm/clients/${a.customerId}`} className="hover:text-accent">
                        {customer}
                      </Link>
                    ) : a.opportunityId ? (
                      <Link href={`/crm/opportunites/${a.opportunityId}`} className="hover:text-accent">
                        {opp}
                      </Link>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="text-text-2">{who ?? "—"}</td>
                  <td>
                    {a.status === "open" && edit && (
                      <div className="flex gap-2">
                        <ActionForm action={doneActivity.bind(null, a.id)} submitLabel="Faite" className="flex">
                          {null}
                        </ActionForm>
                        <ActionForm action={cancelActivity.bind(null, a.id)} submitLabel="Annuler" confirm="Annuler cette activité ?" className="flex">
                          {null}
                        </ActionForm>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
