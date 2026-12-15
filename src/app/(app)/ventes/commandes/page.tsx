import type { Metadata } from "next";
import Link from "next/link";
import { and, count, desc, eq, ilike, inArray, or, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { formatDate } from "@/lib/format";
import { formatMoney } from "@/lib/purchase";
import { isSoStatus, SO_STATUS } from "@/lib/sales-order";
import { SoBadge } from "./so-badge";

export const metadata: Metadata = { title: "Commandes clients" };
const PAGE_SIZE = 50;
const OPEN = ["draft", "pending", "confirmed", "preparing", "partial"];

export default async function OrdersPage({ searchParams }: PageProps<"/ventes/commandes">) {
  const me = await requirePermission("sales", "view");
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const statut = typeof sp.statut === "string" && (isSoStatus(sp.statut) || sp.statut === "tous") ? sp.statut : "encours";
  const page = Math.max(1, Number(sp.page) || 1);
  const where: SQL[] = [];
  if (statut === "encours") where.push(inArray(schema.salesOrder.status, OPEN));
  else if (statut !== "tous") where.push(eq(schema.salesOrder.status, statut));
  if (q) where.push(or(ilike(schema.salesOrder.number, `%${q}%`), ilike(schema.customer.name, `%${q}%`), ilike(schema.customer.code, `%${q}%`), ilike(schema.salesOrder.caseRef, `%${q}%`))!);
  const cond = where.length ? and(...where) : undefined;
  const [{ total }] = await db.select({ total: count() }).from(schema.salesOrder).innerJoin(schema.customer, eq(schema.customer.id, schema.salesOrder.customerId)).where(cond);
  const rows = await db
    .select({ o: schema.salesOrder, customer: schema.customer.name })
    .from(schema.salesOrder)
    .innerJoin(schema.customer, eq(schema.customer.id, schema.salesOrder.customerId))
    .where(cond)
    .orderBy(desc(schema.salesOrder.id))
    .limit(PAGE_SIZE)
    .offset((page - 1) * PAGE_SIZE);
  const [{ pending }] = await db.select({ pending: count() }).from(schema.salesOrder).where(eq(schema.salesOrder.status, "pending"));
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const link = (p: Record<string, string>) => `/ventes/commandes?${new URLSearchParams({ ...(q && { q }), ...(statut !== "encours" && { statut }), ...p })}`;
  const tabs: [string, string][] = [["encours", "En cours"], ...Object.entries(SO_STATUS).map(([k, v]) => [k, v.label] as [string, string]), ["tous", "Toutes"]];

  return (
    <>
      <PageHeader
        eyebrow="Ventes"
        title="Commandes clients"
        description="La confirmation réserve le stock ; seule la livraison le sort. Les implants sur mesure suivent le circuit acompte, fabrication, solde, livraison."
        actions={
          can(me, "sales", "create") && (
            <div className="flex gap-2">
              <Link href="/ventes/commandes/nouveau?type=custom" className="btn btn-ghost">
                Commande sur mesure
              </Link>
              <Link href="/ventes/commandes/nouveau" className="btn btn-primary">
                Nouvelle commande
              </Link>
            </div>
          )
        }
      />
      {pending > 0 && can(me, "sales", "validate") && (
        <Link href="/ventes/commandes?statut=pending" className="card mb-6 block p-4 text-sm hover:border-accent">
          <strong className="text-accent">{pending}</strong> commande(s) attendent votre validation.
        </Link>
      )}
      <nav className="mb-4 flex flex-wrap gap-2">
        {tabs.map(([k, label]) => (
          <Link key={k} href={`/ventes/commandes?${new URLSearchParams({ ...(q && { q }), ...(k !== "encours" && { statut: k }) })}`} className={`btn ${statut === k ? "btn-primary" : "btn-ghost"}`}>
            {label}
          </Link>
        ))}
      </nav>
      <form className="card mb-6 flex flex-wrap items-end gap-3 p-4">
        {statut !== "encours" && <input type="hidden" name="statut" value={statut} />}
        <label className="field min-w-[260px] flex-1">
          <span>Rechercher (n° de commande, client, référence de cas)</span>
          <input className="input" name="q" defaultValue={q} />
        </label>
        <button className="btn">Rechercher</button>
      </form>
      <div className="card overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>N°</th>
              <th>Client</th>
              <th>Date</th>
              <th>Type</th>
              <th>Statut</th>
              <th className="text-right">Total TTC</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="text-text-3">
                  Aucune commande.
                </td>
              </tr>
            )}
            {rows.map(({ o, customer }) => (
              <tr key={o.id}>
                <td className="whitespace-nowrap font-mono text-sm">
                  <Link href={`/ventes/commandes/${o.id}`} className="hover:text-accent">
                    {o.number}
                  </Link>
                </td>
                <td>{customer}</td>
                <td className="whitespace-nowrap text-text-2">{formatDate(o.orderDate)}</td>
                <td className="text-text-2">{o.kind === "custom" ? "Sur mesure" : "Stock"}</td>
                <td>
                  <SoBadge status={o.status} />
                </td>
                <td className="whitespace-nowrap text-right">{formatMoney(o.totalTtc, "MAD")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="mt-4 flex items-center justify-between text-sm text-text-2">
          <span>
            {total} commande(s) · page {page} / {pages}
          </span>
          <div className="flex gap-2">
            {page > 1 && (
              <Link href={link({ page: String(page - 1) })} className="btn btn-ghost">
                Précédente
              </Link>
            )}
            {page < pages && (
              <Link href={link({ page: String(page + 1) })} className="btn btn-ghost">
                Suivante
              </Link>
            )}
          </div>
        </div>
      )}
    </>
  );
}
