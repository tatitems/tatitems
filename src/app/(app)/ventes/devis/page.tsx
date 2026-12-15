import type { Metadata } from "next";
import Link from "next/link";
import { and, count, desc, eq, gte, ilike, inArray, lt, or, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { formatDate } from "@/lib/format";
import { todayMorocco } from "@/lib/lots";
import { formatMoney } from "@/lib/purchase";
import { effectiveStatus, isQuoteStatus, QUOTE_STATUS } from "@/lib/quote";
import { QuoteBadge } from "./quote-badge";

export const metadata: Metadata = { title: "Devis" };
const PAGE_SIZE = 50;
const OPEN = ["draft", "pending", "approved", "sent"];

export default async function QuotesPage({ searchParams }: PageProps<"/ventes/devis">) {
  const me = await requirePermission("sales", "view");
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const statut = typeof sp.statut === "string" && (isQuoteStatus(sp.statut) || sp.statut === "tous") ? sp.statut : "encours";
  const page = Math.max(1, Number(sp.page) || 1);
  const today = todayMorocco();

  const where: SQL[] = [];
  if (statut === "encours") where.push(inArray(schema.quote.status, OPEN));
  else if (statut === "expired") where.push(and(inArray(schema.quote.status, ["approved", "sent"]), lt(schema.quote.validUntil, today))!);
  else if (statut === "approved" || statut === "sent") where.push(and(eq(schema.quote.status, statut), gte(schema.quote.validUntil, today))!);
  else if (statut !== "tous") where.push(eq(schema.quote.status, statut));
  if (q) where.push(or(ilike(schema.quote.number, `%${q}%`), ilike(schema.customer.name, `%${q}%`), ilike(schema.customer.code, `%${q}%`))!);
  const cond = where.length ? and(...where) : undefined;
  const [{ total }] = await db.select({ total: count() }).from(schema.quote).innerJoin(schema.customer, eq(schema.customer.id, schema.quote.customerId)).where(cond);
  const rows = await db
    .select({ qt: schema.quote, customer: schema.customer.name })
    .from(schema.quote)
    .innerJoin(schema.customer, eq(schema.customer.id, schema.quote.customerId))
    .where(cond)
    .orderBy(desc(schema.quote.id))
    .limit(PAGE_SIZE)
    .offset((page - 1) * PAGE_SIZE);
  const [{ pending }] = await db.select({ pending: count() }).from(schema.quote).where(eq(schema.quote.status, "pending"));
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const link = (p: Record<string, string>) => `/ventes/devis?${new URLSearchParams({ ...(q && { q }), ...(statut !== "encours" && { statut }), ...p })}`;
  const tabs: [string, string][] = [["encours", "En cours"], ...Object.entries(QUOTE_STATUS).filter(([k]) => k !== "revised").map(([k, v]) => [k, v.label] as [string, string]), ["tous", "Tous"]];

  return (
    <>
      <PageHeader
        eyebrow="Ventes"
        title="Devis"
        description="Brouillon, validation (par la direction au-delà de la remise maximale de Paramètres), envoi au client, puis commande."
        actions={
          can(me, "sales", "create") && (
            <Link href="/ventes/devis/nouveau" className="btn btn-primary">
              Nouveau devis
            </Link>
          )
        }
      />
      {pending > 0 && can(me, "sales", "validate") && (
        <Link href="/ventes/devis?statut=pending" className="card mb-6 block p-4 text-sm hover:border-accent">
          <strong className="text-accent">{pending}</strong> devis attendent votre validation.
        </Link>
      )}
      <nav className="mb-4 flex flex-wrap gap-2">
        {tabs.map(([k, label]) => (
          <Link key={k} href={`/ventes/devis?${new URLSearchParams({ ...(q && { q }), ...(k !== "encours" && { statut: k }) })}`} className={`btn ${statut === k ? "btn-primary" : "btn-ghost"}`}>
            {label}
          </Link>
        ))}
      </nav>
      <form className="card mb-6 flex flex-wrap items-end gap-3 p-4">
        {statut !== "encours" && <input type="hidden" name="statut" value={statut} />}
        <label className="field min-w-[260px] flex-1">
          <span>Rechercher (n° de devis, client)</span>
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
              <th>Valable jusqu&apos;au</th>
              <th>Statut</th>
              <th className="text-right">Total TTC</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="text-text-3">
                  Aucun devis.
                </td>
              </tr>
            )}
            {rows.map(({ qt, customer }) => (
              <tr key={qt.id}>
                <td className="whitespace-nowrap font-mono text-sm">
                  <Link href={`/ventes/devis/${qt.id}`} className="hover:text-accent">
                    {qt.number}
                  </Link>
                  {qt.version > 1 && <span className="text-text-3"> v{qt.version}</span>}
                </td>
                <td>{customer}</td>
                <td className="whitespace-nowrap text-text-2">{formatDate(qt.quoteDate)}</td>
                <td className="whitespace-nowrap text-text-2">{formatDate(qt.validUntil)}</td>
                <td>
                  <QuoteBadge status={effectiveStatus(qt.status, qt.validUntil, today)} />
                </td>
                <td className="whitespace-nowrap text-right">{formatMoney(qt.totalTtc, "MAD")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="mt-4 flex items-center justify-between text-sm text-text-2">
          <span>
            {total} devis · page {page} / {pages}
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
