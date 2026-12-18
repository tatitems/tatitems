import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { STAGES, type Stage } from "@/lib/crm";
import { PrivacyPanel } from "../../privacy-panel";
import { ActivityList } from "../../activites/activity-list";
import { formatDateTime } from "@/lib/format";
import { formatMoney } from "@/lib/purchase";
import { QUOTE_STATUS, type QuoteStatus } from "@/lib/quote";
import { SO_STATUS, type SoStatus } from "@/lib/sales-order";
import { saveCustomer, setCustomerActive } from "../actions";
import { CustomerForm, loadCustomerLists } from "../customer-form";

export const metadata: Metadata = { title: "Client" };

export default async function CustomerPage({ params }: PageProps<"/crm/clients/[id]">) {
  const { id } = await params;
  const me = await requirePermission("crm", "view");
  const edit = can(me, "crm", "edit");
  const [row] = await db
    .select({ c: schema.customer, category: schema.customerCategory.name, catDiscount: schema.customerCategory.discountPct, rep: schema.user.name })
    .from(schema.customer)
    .leftJoin(schema.customerCategory, eq(schema.customerCategory.id, schema.customer.categoryId))
    .leftJoin(schema.user, eq(schema.user.id, schema.customer.salesRepId))
    .where(eq(schema.customer.id, id));
  if (!row) notFound();
  const { c } = row;
  const discount = c.discountPct != null ? Number(c.discountPct) : Number(row.catDiscount ?? 0);
  const opps = await db.select().from(schema.opportunity).where(eq(schema.opportunity.customerId, id)).orderBy(desc(schema.opportunity.id)).limit(20);
  const commercial = can(me, "sales", "view")
    ? [
        ...(await db.select().from(schema.quote).where(eq(schema.quote.customerId, id)).orderBy(desc(schema.quote.id)).limit(10)).map((x) => ({ href: "/ventes/devis/" + x.id, number: x.number + (x.version > 1 ? " v" + x.version : ""), kind: "Devis", ttc: x.totalTtc, label: QUOTE_STATUS[x.status as QuoteStatus]?.label ?? x.status, at: x.createdAt })),
        ...(await db.select().from(schema.salesOrder).where(eq(schema.salesOrder.customerId, id)).orderBy(desc(schema.salesOrder.id)).limit(10)).map((x) => ({ href: "/ventes/commandes/" + x.id, number: x.number, kind: "Commande", ttc: x.totalTtc, label: SO_STATUS[x.status as SoStatus]?.label ?? x.status, at: x.createdAt })),
      ].sort((a, b) => b.at.getTime() - a.at.getTime())
    : [];
  const history = await db
    .select()
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.entity, "customer"), eq(schema.auditLog.entityId, id)))
    .orderBy(desc(schema.auditLog.at))
    .limit(15);

  return (
    <>
      <PageHeader
        eyebrow={`Client · ${c.code}`}
        title={c.name}
        description={
          <>
            {row.category ?? "Non classé"}
            {c.city && ` · ${c.city}`} · {c.active ? "Actif" : "Inactif"}
          </>
        }
        actions={
          <Link href="/crm/clients" className="btn btn-ghost">
            Retour
          </Link>
        }
      />
      <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
        <CustomerForm action={saveCustomer.bind(null, id)} lists={await loadCustomerLists()} c={c} disabled={!edit} />
        <aside className="flex flex-col gap-6">
          <dl className="card flex flex-col gap-2 p-5 text-sm">
            <div className="flex justify-between gap-4">
              <dt className="text-text-2">Remise appliquée</dt>
              <dd>{discount} %{c.discountPct == null && row.category ? ` (catégorie)` : ""}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-text-2">Plafond de crédit</dt>
              <dd>{c.creditLimit == null ? "Aucun" : formatMoney(c.creditLimit, "MAD")}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-text-2">Commercial</dt>
              <dd>{row.rep ?? "—"}</dd>
            </div>
          </dl>
          <section className="card p-5">
            <h2 className="mb-2 font-medium">Devis, commandes et factures</h2>
            {commercial.length === 0 ? (
              <p className="text-sm text-text-3">Aucun devis ni commande pour l&apos;instant.</p>
            ) : (
              <ul className="divide-y divide-line text-sm">
                {commercial.map((r) => (
                  <li key={r.href} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <Link href={r.href} className="font-mono hover:text-accent">
                      {r.number}
                    </Link>
                    <span className="text-text-2">
                      {r.kind} · {formatMoney(r.ttc, "MAD")}
                    </span>
                    <span className="badge">{r.label}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <ActivityList where={eq(schema.activity.customerId, id)} newHref={can(me, "crm", "create") ? `/crm/activites/nouveau?client=${id}` : null} />
          <section className="card p-5">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h2 className="font-medium">Opportunités</h2>
              {can(me, "crm", "create") && (
                <Link href={`/crm/opportunites/nouveau?client=${id}`} className="btn btn-ghost">
                  Nouvelle opportunité
                </Link>
              )}
            </div>
            {opps.length === 0 ? (
              <p className="text-sm text-text-3">Aucune opportunité.</p>
            ) : (
              <ul className="divide-y divide-line text-sm">
                {opps.map((o) => (
                  <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <Link href={`/crm/opportunites/${o.id}`} className="hover:text-accent">
                      {o.title}
                    </Link>
                    <span className="text-text-2">{formatMoney(o.amount, "MAD")}</span>
                    <span className="badge">{STAGES[o.stage as Stage]?.label ?? o.stage}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {edit && (
            <section className="card p-5">
              <h2 className="mb-2 font-medium">{c.active ? "Désactiver" : "Réactiver"}</h2>
              <p className="mb-3 text-sm text-text-3">Un client ne se supprime pas : son historique reste. Désactivé, il n&apos;est plus proposé pour de nouveaux devis.</p>
              <ActionForm action={setCustomerActive.bind(null, id, !c.active)} submitLabel={c.active ? "Désactiver le client" : "Réactiver le client"} confirm={c.active ? "Désactiver ce client ?" : undefined}>
                {null}
              </ActionForm>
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
        <PrivacyPanel kind="customer" id={id} canExport={can(me, "crm", "export")} canErase={can(me, "crm", "delete")} />
        </aside>
      </div>
    </>
  );
}
