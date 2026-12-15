import type { Metadata } from "next";
import Link from "next/link";
import { and, count, desc, eq, ilike, or, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { formatDate } from "@/lib/format";
import { formatMoney } from "@/lib/purchase";
import { INVOICE_STATUS, isInvoiceStatus } from "@/lib/supplier-invoice-status";
import { NoCosts } from "../commandes/no-costs";
import { InvoiceBadge } from "./invoice-badge";

export const metadata: Metadata = { title: "Factures fournisseurs" };

export default async function InvoicesPage({ searchParams }: PageProps<"/achats/factures">) {
  const me = await requirePermission("purchases", "view");
  if (!me.permissions.has("special:costs")) return <NoCosts />;
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const statut = typeof sp.statut === "string" && isInvoiceStatus(sp.statut) ? sp.statut : "tous";
  const where: SQL[] = [];
  if (statut !== "tous") where.push(eq(schema.supplierInvoice.status, statut));
  if (q) where.push(or(ilike(schema.supplierInvoice.number, `%${q}%`), ilike(schema.supplierInvoice.supplierRef, `%${q}%`), ilike(schema.supplier.tradeName, `%${q}%`), ilike(schema.purchaseOrder.number, `%${q}%`))!);
  const rows = await db
    .select({ inv: schema.supplierInvoice, supplier: schema.supplier.tradeName, po: schema.purchaseOrder.number })
    .from(schema.supplierInvoice)
    .innerJoin(schema.supplier, eq(schema.supplier.id, schema.supplierInvoice.supplierId))
    .innerJoin(schema.purchaseOrder, eq(schema.purchaseOrder.id, schema.supplierInvoice.orderId))
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(schema.supplierInvoice.id))
    .limit(200);
  const [{ pending }] = await db.select({ pending: count() }).from(schema.supplierInvoice).where(eq(schema.supplierInvoice.status, "pending"));
  const tabs: [string, string][] = [["tous", "Toutes"], ...Object.entries(INVOICE_STATUS).map(([k, v]) => [k, v.label] as [string, string])];

  return (
    <>
      <PageHeader
        eyebrow="Achats"
        title="Factures fournisseurs"
        description="Saisie depuis la commande (bouton « Saisir la facture ») et rapprochement avec la commande et les réceptions."
      />
      {pending > 0 && can(me, "purchases", "validate") && (
        <Link href="/achats/factures?statut=pending" className="card mb-6 block p-4 text-sm hover:border-accent">
          <strong className="text-accent">{pending}</strong> facture(s) en écart attendent votre validation avant paiement.
        </Link>
      )}
      <nav className="mb-4 flex flex-wrap gap-2">
        {tabs.map(([k, label]) => (
          <Link key={k} href={`/achats/factures?${new URLSearchParams({ ...(q && { q }), ...(k !== "tous" && { statut: k }) })}`} className={`btn ${statut === k ? "btn-primary" : "btn-ghost"}`}>
            {label}
          </Link>
        ))}
      </nav>
      <form className="card mb-6 flex flex-wrap items-end gap-3 p-4">
        {statut !== "tous" && <input type="hidden" name="statut" value={statut} />}
        <label className="field min-w-[260px] flex-1">
          <span>Rechercher (n°, n° fournisseur, fournisseur, commande)</span>
          <input className="input" name="q" defaultValue={q} />
        </label>
        <button className="btn">Rechercher</button>
      </form>
      <div className="card overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>N°</th>
              <th>N° fournisseur</th>
              <th>Fournisseur</th>
              <th>Commande</th>
              <th>Date</th>
              <th>Échéance</th>
              <th className="text-right">TTC</th>
              <th className="text-right">TTC (MAD)</th>
              <th>Statut</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={9} className="text-text-3">
                  Aucune facture.
                </td>
              </tr>
            )}
            {rows.map(({ inv, supplier, po }) => (
              <tr key={inv.id}>
                <td className="font-mono text-sm">
                  <Link href={`/achats/factures/${inv.id}`} className="hover:text-accent">
                    {inv.number}
                  </Link>
                </td>
                <td className="text-sm">{inv.supplierRef}</td>
                <td>{supplier}</td>
                <td className="font-mono text-sm">{po}</td>
                <td className="text-text-2">{formatDate(inv.invoiceDate)}</td>
                <td className="text-text-2">{inv.dueDate ? formatDate(inv.dueDate) : "—"}</td>
                <td className="whitespace-nowrap text-right">{formatMoney(inv.totalTtc, inv.currency)}</td>
                <td className="whitespace-nowrap text-right text-text-2">{formatMoney(inv.totalTtcMad, "MAD")}</td>
                <td>
                  <InvoiceBadge status={inv.status} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
