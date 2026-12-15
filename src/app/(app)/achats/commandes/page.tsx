import type { Metadata } from "next";
import Link from "next/link";
import { and, count, desc, eq, ilike, inArray, or, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { formatDate } from "@/lib/format";
import { formatMoney, isPoStatus, PO_STATUS } from "@/lib/purchase";
import { PoBadge } from "./po-badge";

export const metadata: Metadata = { title: "Commandes fournisseurs" };

const PAGE_SIZE = 50;
/** « En cours » : tout ce qui n'est ni réceptionné ni annulé. */
const OPEN = ["draft", "pending", "approved", "sent", "partial"];

export default async function OrdersPage({ searchParams }: PageProps<"/achats/commandes">) {
  const me = await requirePermission("purchases", "view");
  const costs = me.permissions.has("special:costs");
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const statut = typeof sp.statut === "string" && (isPoStatus(sp.statut) || sp.statut === "tous") ? sp.statut : "encours";
  const page = Math.max(1, Number(sp.page) || 1);

  const where: SQL[] = [];
  if (statut === "encours") where.push(inArray(schema.purchaseOrder.status, OPEN));
  else if (statut !== "tous") where.push(eq(schema.purchaseOrder.status, statut));
  if (q) where.push(or(ilike(schema.purchaseOrder.number, `%${q}%`), ilike(schema.supplier.tradeName, `%${q}%`), ilike(schema.supplier.code, `%${q}%`))!);
  const cond = where.length ? and(...where) : undefined;
  const base = db.select({ total: count() }).from(schema.purchaseOrder).innerJoin(schema.supplier, eq(schema.supplier.id, schema.purchaseOrder.supplierId));
  const [{ total }] = await base.where(cond);
  const rows = await db
    .select({ po: schema.purchaseOrder, supplier: schema.supplier.tradeName })
    .from(schema.purchaseOrder)
    .innerJoin(schema.supplier, eq(schema.supplier.id, schema.purchaseOrder.supplierId))
    .where(cond)
    .orderBy(desc(schema.purchaseOrder.id))
    .limit(PAGE_SIZE)
    .offset((page - 1) * PAGE_SIZE);
  const [{ pending }] = await db.select({ pending: count() }).from(schema.purchaseOrder).where(eq(schema.purchaseOrder.status, "pending"));
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const link = (p: Record<string, string>) => `/achats/commandes?${new URLSearchParams({ ...(q && { q }), ...(statut !== "encours" && { statut }), ...p })}`;
  const tabs: [string, string][] = [["encours", "En cours"], ...Object.entries(PO_STATUS).map(([k, v]) => [k, v.label] as [string, string]), ["tous", "Toutes"]];

  return (
    <>
      <PageHeader
        eyebrow="Achats"
        title="Commandes fournisseurs"
        description="Brouillon, validation (par la direction au-delà du seuil de Paramètres), envoi, puis réception."
        actions={
          can(me, "purchases", "create") &&
          costs && (
            <Link href="/achats/commandes/nouveau" className="btn btn-primary">
              Nouvelle commande
            </Link>
          )
        }
      />

      {pending > 0 && can(me, "purchases", "validate") && (
        <Link href="/achats/commandes?statut=pending" className="card mb-6 block p-4 text-sm hover:border-accent">
          <strong className="text-accent">{pending}</strong> commande(s) attendent votre validation.
        </Link>
      )}

      <nav className="mb-4 flex flex-wrap gap-2">
        {tabs.map(([k, label]) => (
          <Link key={k} href={`/achats/commandes?${new URLSearchParams({ ...(q && { q }), ...(k !== "encours" && { statut: k }) })}`} className={`btn ${statut === k ? "btn-primary" : "btn-ghost"}`}>
            {label}
          </Link>
        ))}
      </nav>
      <form className="card mb-6 flex flex-wrap items-end gap-3 p-4">
        {statut !== "encours" && <input type="hidden" name="statut" value={statut} />}
        <label className="field min-w-[260px] flex-1">
          <span>Rechercher (n° de commande, fournisseur)</span>
          <input className="input" name="q" defaultValue={q} />
        </label>
        <button className="btn">Rechercher</button>
      </form>

      <div className="card overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>N°</th>
              <th>Fournisseur</th>
              <th>Date</th>
              <th>Livraison prévue</th>
              <th>Statut</th>
              {costs && <th className="text-right">Total TTC</th>}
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
            {rows.map(({ po, supplier }) => (
              <tr key={po.id}>
                <td className="whitespace-nowrap font-mono text-sm">
                  <Link href={`/achats/commandes/${po.id}`} className="hover:text-accent">
                    {po.number}
                  </Link>
                </td>
                <td>{supplier}</td>
                <td className="whitespace-nowrap text-text-2">{formatDate(po.orderDate)}</td>
                <td className="whitespace-nowrap text-text-2">{po.expectedDate ? formatDate(po.expectedDate) : "—"}</td>
                <td>
                  <PoBadge status={po.status} />
                </td>
                {costs && <td className="whitespace-nowrap text-right">{formatMoney(po.totalTtc, po.currency)}</td>}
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
