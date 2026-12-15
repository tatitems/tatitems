import type { Metadata } from "next";
import Link from "next/link";
import { and, count, desc, eq, ilike, or, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/authz";
import { RETURN_STATUS } from "@/lib/customer-return";
import { formatDate } from "@/lib/format";

export const metadata: Metadata = { title: "Retours clients" };
const PAGE_SIZE = 50;

export default async function ReturnsPage({ searchParams }: PageProps<"/ventes/retours">) {
  await requirePermission("sales", "view");
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const statut = typeof sp.statut === "string" && (sp.statut in RETURN_STATUS || sp.statut === "tous") ? sp.statut : "received";
  const page = Math.max(1, Number(sp.page) || 1);
  const where: SQL[] = [];
  if (statut !== "tous") where.push(eq(schema.customerReturn.status, statut));
  if (q) where.push(or(ilike(schema.customerReturn.number, `%${q}%`), ilike(schema.delivery.number, `%${q}%`), ilike(schema.customer.name, `%${q}%`))!);
  const cond = where.length ? and(...where) : undefined;
  const [{ total }] = await db
    .select({ total: count() })
    .from(schema.customerReturn)
    .innerJoin(schema.delivery, eq(schema.delivery.id, schema.customerReturn.deliveryId))
    .innerJoin(schema.customer, eq(schema.customer.id, schema.customerReturn.customerId))
    .where(cond);
  const rows = await db
    .select({ r: schema.customerReturn, bl: schema.delivery.number, customer: schema.customer.name })
    .from(schema.customerReturn)
    .innerJoin(schema.delivery, eq(schema.delivery.id, schema.customerReturn.deliveryId))
    .innerJoin(schema.customer, eq(schema.customer.id, schema.customerReturn.customerId))
    .where(cond)
    .orderBy(desc(schema.customerReturn.id))
    .limit(PAGE_SIZE)
    .offset((page - 1) * PAGE_SIZE);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const link = (p: Record<string, string>) => `/ventes/retours?${new URLSearchParams({ ...(q && { q }), ...(statut !== "received" && { statut }), ...p })}`;
  const tabs: [string, string][] = [...Object.entries(RETURN_STATUS).map(([k, v]) => [k, v.label] as [string, string]), ["tous", "Tous"]];

  return (
    <>
      <PageHeader eyebrow="Ventes" title="Retours clients" description="Un retour entre en Quarantaine, référencé au bon de livraison et au lot. Il se crée depuis la fiche du bon de livraison." />
      <nav className="mb-4 flex flex-wrap gap-2">
        {tabs.map(([k, label]) => (
          <Link key={k} href={`/ventes/retours?${new URLSearchParams({ ...(q && { q }), ...(k !== "received" && { statut: k }) })}`} className={`btn ${statut === k ? "btn-primary" : "btn-ghost"}`}>
            {label}
          </Link>
        ))}
      </nav>
      <form className="card mb-6 flex flex-wrap items-end gap-3 p-4">
        {statut !== "received" && <input type="hidden" name="statut" value={statut} />}
        <label className="field min-w-[260px] flex-1">
          <span>Rechercher (n° de retour, bon, client)</span>
          <input className="input" name="q" defaultValue={q} />
        </label>
        <button className="btn">Rechercher</button>
      </form>
      <div className="card overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>Retour</th>
              <th>Bon d&apos;origine</th>
              <th>Client</th>
              <th>Date</th>
              <th>Motif</th>
              <th>État</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="text-text-3">
                  Aucun retour.
                </td>
              </tr>
            )}
            {rows.map(({ r, bl, customer }) => (
              <tr key={r.id}>
                <td className="whitespace-nowrap font-mono text-sm">
                  <Link href={`/ventes/retours/${r.id}`} className="hover:text-accent">
                    {r.number}
                  </Link>
                </td>
                <td className="font-mono text-sm">
                  <Link href={`/ventes/livraisons/${r.deliveryId}`} className="hover:text-accent">
                    {bl}
                  </Link>
                </td>
                <td>{customer}</td>
                <td className="whitespace-nowrap text-text-2">{formatDate(r.returnDate)}</td>
                <td className="max-w-[260px] truncate text-text-2">{r.reason}</td>
                <td>
                  <span className={`badge ${RETURN_STATUS[r.status as keyof typeof RETURN_STATUS]?.tone ?? ""}`}>{RETURN_STATUS[r.status as keyof typeof RETURN_STATUS]?.label ?? r.status}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="mt-4 flex items-center justify-between text-sm text-text-2">
          <span>
            {total} retour(s) · page {page} / {pages}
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
