import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { formatDateTime } from "@/lib/format";
import { formatMoney } from "@/lib/purchase";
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
            <p className="text-sm text-text-3">L&apos;historique commercial du client apparaîtra ici avec les devis (étape suivante).</p>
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
        </aside>
      </div>
    </>
  );
}
