import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm, Field } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { PROSPECT_STATUS, STAGES, type ProspectStatus, type Stage } from "@/lib/crm";
import { formatDateTime } from "@/lib/format";
import { formatMad } from "@/lib/pricing";
import { PrivacyPanel } from "../../privacy-panel";
import { ActivityList } from "../../activites/activity-list";
import { convertProspectAction, loseProspectAction } from "../actions";
import { ProspectForm } from "../prospect-form";

export const metadata: Metadata = { title: "Prospect" };

export default async function ProspectPage({ params }: PageProps<"/crm/prospects/[id]">) {
  const me = await requirePermission("crm", "view");
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const [p] = await db.select().from(schema.prospect).where(eq(schema.prospect.id, id));
  if (!p) notFound();
  const status = p.status as ProspectStatus;
  const opps = await db.select().from(schema.opportunity).where(eq(schema.opportunity.prospectId, id)).orderBy(desc(schema.opportunity.id));
  const history = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.entity, "prospect"), eq(schema.auditLog.entityId, String(id)))).orderBy(desc(schema.auditLog.at)).limit(30);
  return (
    <>
      <PageHeader
        eyebrow="Prospect"
        title={p.establishment || p.name}
        description={
          <>
            <span className={`badge ${PROSPECT_STATUS[status].tone}`}>{PROSPECT_STATUS[status].label}</span>
            {p.customerId && (
              <>
                {" "}
                ·{" "}
                <Link href={`/crm/clients/${p.customerId}`} className="hover:text-accent">
                  voir le client
                </Link>
              </>
            )}
            {p.lostReason && <> · {p.lostReason}</>}
          </>
        }
        actions={
          <Link href="/crm/prospects" className="btn btn-ghost">
            Retour
          </Link>
        }
      />
      <div className="grid gap-6 xl:grid-cols-[1fr_320px]">
        <div className="flex min-w-0 flex-col gap-6">
          {status === "converted" ? <p className="card p-5 text-sm text-text-2">Ce prospect est devenu client : sa fiche se modifie côté client.</p> : can(me, "crm", "edit") && <ProspectForm p={p} />}
          <ActivityList where={eq(schema.activity.prospectId, id)} newHref={can(me, "crm", "create") ? `/crm/activites/nouveau?prospect=${id}` : null} />
          <section>
            <p className="eyebrow mb-3">Opportunités</p>
            <div className="card overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th>Opportunité</th>
                    <th>Étape</th>
                    <th className="text-right">Montant</th>
                  </tr>
                </thead>
                <tbody>
                  {opps.length === 0 && (
                    <tr>
                      <td colSpan={3} className="text-text-3">
                        Aucune opportunité.
                      </td>
                    </tr>
                  )}
                  {opps.map((o) => (
                    <tr key={o.id}>
                      <td>
                        <Link href={`/crm/opportunites/${o.id}`} className="hover:text-accent">
                          {o.title}
                        </Link>
                      </td>
                      <td>{STAGES[o.stage as Stage]?.label ?? o.stage}</td>
                      <td className="text-right">{formatMad(o.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
        <aside className="flex flex-col gap-6">
          {status === "open" && can(me, "crm", "create") && (
            <section className="card p-5">
              <h2 className="mb-3 font-medium">Actions</h2>
              <div className="flex flex-col gap-3">
                <Link href={`/crm/opportunites/nouveau?prospect=${id}`} className="btn btn-ghost">
                  Nouvelle opportunité
                </Link>
                <ActionForm action={convertProspectAction.bind(null, id)} submitLabel="Transformer en client" confirm="Créer le client à partir de ce prospect ?" className="flex flex-col gap-3">
                  {null}
                </ActionForm>
              </div>
            </section>
          )}
          {status === "open" && can(me, "crm", "edit") && (
            <details className="card p-5">
              <summary className="cursor-pointer font-medium">Marquer perdu</summary>
              <ActionForm action={loseProspectAction.bind(null, id)} submitLabel="Marquer perdu" confirm="Marquer ce prospect perdu ?" className="mt-3 flex flex-col gap-3">
                <Field name="why" label="Motif" required />
              </ActionForm>
            </details>
          )}
          <PrivacyPanel kind="prospect" id={String(id)} canExport={can(me, "crm", "export")} canErase={can(me, "crm", "delete")} />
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
