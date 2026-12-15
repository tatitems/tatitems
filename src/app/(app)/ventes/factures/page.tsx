import type { Metadata } from "next";
import Link from "next/link";
import { and, count, desc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { formatDate } from "@/lib/format";
import { KIND_LABEL, PURPOSE_LABEL } from "@/lib/invoice-rules";
import { todayMorocco } from "@/lib/lots";
import { formatMad } from "@/lib/pricing";
import { InvoiceBadge } from "./invoice-badge";

export const metadata: Metadata = { title: "Factures" };
const PAGE_SIZE = 50;
const TABS: [string, string][] = [
  ["tous", "Toutes"],
  ["draft", "Brouillons"],
  ["open", "À encaisser"],
  ["overdue", "En retard"],
  ["paid", "Payées"],
  ["proforma", "Pro forma"],
];

export default async function InvoicesPage({ searchParams }: PageProps<"/ventes/factures">) {
  const me = await requirePermission("invoicing", "view");
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const vue = typeof sp.vue === "string" && TABS.some(([k]) => k === sp.vue) ? sp.vue : "tous";
  const page = Math.max(1, Number(sp.page) || 1);
  const today = todayMorocco();
  const left = sql`(${schema.salesInvoice.totalTtc} - ${schema.salesInvoice.paidAmount})`;
  const where: SQL[] = [];
  if (vue === "draft") where.push(eq(schema.salesInvoice.status, "draft"));
  if (vue === "proforma") where.push(eq(schema.salesInvoice.kind, "proforma"));
  if (vue === "open") where.push(eq(schema.salesInvoice.kind, "invoice"), sql`${schema.salesInvoice.status} in ('validated','sent')`, sql`${left} > 0.004`);
  if (vue === "overdue") where.push(eq(schema.salesInvoice.kind, "invoice"), sql`${schema.salesInvoice.status} in ('validated','sent')`, sql`${left} > 0.004`, sql`${schema.salesInvoice.dueDate} < ${today}`);
  if (vue === "paid") where.push(eq(schema.salesInvoice.kind, "invoice"), sql`${schema.salesInvoice.status} in ('validated','sent')`, sql`${left} <= 0.004`);
  if (q) where.push(or(ilike(schema.salesInvoice.number, `%${q}%`), ilike(schema.customer.name, `%${q}%`))!);
  const cond = where.length ? and(...where) : undefined;
  const [{ total }] = await db.select({ total: count() }).from(schema.salesInvoice).innerJoin(schema.customer, eq(schema.customer.id, schema.salesInvoice.customerId)).where(cond);
  const rows = await db
    .select({ i: schema.salesInvoice, customer: schema.customer.name })
    .from(schema.salesInvoice)
    .innerJoin(schema.customer, eq(schema.customer.id, schema.salesInvoice.customerId))
    .where(cond)
    .orderBy(desc(schema.salesInvoice.id))
    .limit(PAGE_SIZE)
    .offset((page - 1) * PAGE_SIZE);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const link = (p: Record<string, string>) => `/ventes/factures?${new URLSearchParams({ ...(q && { q }), ...(vue !== "tous" && { vue }), ...p })}`;

  return (
    <>
      <PageHeader
        eyebrow="Ventes"
        title="Factures"
        description="Une facture reprend un ou plusieurs bons de livraison livrés du même client. Une facture validée ne se modifie plus : on émet un avoir."
        actions={
          can(me, "invoicing", "create") && (
            <Link href="/ventes/factures/nouvelle" className="btn btn-primary">
              Nouvelle facture
            </Link>
          )
        }
      />
      <nav className="mb-4 flex flex-wrap gap-2">
        {TABS.map(([k, label]) => (
          <Link key={k} href={`/ventes/factures?${new URLSearchParams({ ...(q && { q }), ...(k !== "tous" && { vue: k }) })}`} className={`btn ${vue === k ? "btn-primary" : "btn-ghost"}`}>
            {label}
          </Link>
        ))}
      </nav>
      <form className="card mb-6 flex flex-wrap items-end gap-3 p-4">
        {vue !== "tous" && <input type="hidden" name="vue" value={vue} />}
        <label className="field min-w-[260px] flex-1">
          <span>Rechercher (numéro, client)</span>
          <input className="input" name="q" defaultValue={q} />
        </label>
        <button className="btn">Rechercher</button>
      </form>
      <div className="card overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>Numéro</th>
              <th>Client</th>
              <th>Date</th>
              <th>Échéance</th>
              <th className="text-right">Total TTC</th>
              <th className="text-right">Reste</th>
              <th>État</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={7} className="text-text-3">
                  Aucune facture.
                </td>
              </tr>
            )}
            {rows.map(({ i, customer }) => (
              <tr key={i.id}>
                <td className="whitespace-nowrap font-mono text-sm">
                  <Link href={`/ventes/factures/${i.id}`} className="hover:text-accent">
                    {i.number ?? "Brouillon"}
                  </Link>
                  {(i.kind !== "invoice" || i.purpose !== "standard") && <span className="block font-sans text-xs text-text-3">{i.kind === "proforma" ? KIND_LABEL.proforma : PURPOSE_LABEL[i.purpose]}</span>}
                </td>
                <td>{customer}</td>
                <td className="whitespace-nowrap text-text-2">{formatDate(i.invoiceDate)}</td>
                <td className="whitespace-nowrap text-text-2">{i.kind === "proforma" ? "—" : formatDate(i.dueDate)}</td>
                <td className="text-right">{formatMad(i.totalTtc)}</td>
                <td className="text-right">{i.kind === "proforma" || i.status === "draft" ? "—" : formatMad(Number(i.totalTtc) - Number(i.paidAmount))}</td>
                <td>
                  <InvoiceBadge inv={i} today={today} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="mt-4 flex items-center justify-between text-sm text-text-2">
          <span>
            {total} document(s) · page {page} / {pages}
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
