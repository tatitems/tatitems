import type { Metadata } from "next";
import Link from "next/link";
import { and, count, desc, eq, ilike, or, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/authz";
import { formatDate } from "@/lib/format";

export const metadata: Metadata = { title: "Livraisons" };
const PAGE_SIZE = 50;

export default async function DeliveriesPage({ searchParams }: PageProps<"/ventes/livraisons">) {
  await requirePermission("sales", "view");
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const etat = sp.etat === "annules" ? "annules" : sp.etat === "tous" ? "tous" : "valides";
  const page = Math.max(1, Number(sp.page) || 1);
  const where: SQL[] = [];
  if (etat !== "tous") where.push(eq(schema.delivery.status, etat === "annules" ? "cancelled" : "delivered"));
  if (q) where.push(or(ilike(schema.delivery.number, `%${q}%`), ilike(schema.salesOrder.number, `%${q}%`), ilike(schema.customer.name, `%${q}%`))!);
  const cond = where.length ? and(...where) : undefined;
  const base = () => db.select({ total: count() }).from(schema.delivery).innerJoin(schema.salesOrder, eq(schema.salesOrder.id, schema.delivery.orderId)).innerJoin(schema.customer, eq(schema.customer.id, schema.delivery.customerId));
  const [{ total }] = await base().where(cond);
  const rows = await db
    .select({ d: schema.delivery, order: schema.salesOrder.number, customer: schema.customer.name })
    .from(schema.delivery)
    .innerJoin(schema.salesOrder, eq(schema.salesOrder.id, schema.delivery.orderId))
    .innerJoin(schema.customer, eq(schema.customer.id, schema.delivery.customerId))
    .where(cond)
    .orderBy(desc(schema.delivery.id))
    .limit(PAGE_SIZE)
    .offset((page - 1) * PAGE_SIZE);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const link = (p: number) => `/ventes/livraisons?${new URLSearchParams({ ...(q && { q }), ...(etat !== "valides" && { etat }), page: String(p) })}`;

  return (
    <>
      <PageHeader eyebrow="Ventes" title="Livraisons" description="Chaque bon de livraison porte son numéro et les lots ou numéros de série remis. Un bon se crée depuis une commande confirmée." />
      <form className="card mb-6 flex flex-wrap items-end gap-3 p-4">
        <label className="field min-w-[260px] flex-1">
          <span>Rechercher (n° de bon, commande, client)</span>
          <input className="input" name="q" defaultValue={q} />
        </label>
        <label className="field w-44">
          <span>État</span>
          <select className="input" name="etat" defaultValue={etat}>
            <option value="valides">Valides</option>
            <option value="annules">Annulés</option>
            <option value="tous">Tous</option>
          </select>
        </label>
        <button className="btn">Filtrer</button>
      </form>
      <div className="card overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>Bon</th>
              <th>Commande</th>
              <th>Client</th>
              <th>Date</th>
              <th>Bon signé</th>
              <th>État</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="text-text-3">
                  Aucune livraison.
                </td>
              </tr>
            )}
            {rows.map(({ d, order, customer }) => (
              <tr key={d.id}>
                <td className="whitespace-nowrap font-mono text-sm">
                  <Link href={`/ventes/livraisons/${d.id}`} className="hover:text-accent">
                    {d.number}
                  </Link>
                </td>
                <td className="font-mono text-sm">
                  <Link href={`/ventes/commandes/${d.orderId}`} className="hover:text-accent">
                    {order}
                  </Link>
                </td>
                <td>{customer}</td>
                <td className="whitespace-nowrap text-text-2">{formatDate(d.deliveryDate)}</td>
                <td className="text-text-2">{d.signedKey ? "Joint" : "—"}</td>
                <td>
                  <span className={`badge ${d.status === "cancelled" ? "" : "badge-ok"}`}>{d.status === "cancelled" ? "Annulé" : "Livré"}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="mt-4 flex items-center justify-between text-sm text-text-2">
          <span>
            {total} bon(s) · page {page} / {pages}
          </span>
          <div className="flex gap-2">
            {page > 1 && (
              <Link href={link(page - 1)} className="btn btn-ghost">
                Précédente
              </Link>
            )}
            {page < pages && (
              <Link href={link(page + 1)} className="btn btn-ghost">
                Suivante
              </Link>
            )}
          </div>
        </div>
      )}
    </>
  );
}
