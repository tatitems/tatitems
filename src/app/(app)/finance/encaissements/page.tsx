import type { Metadata } from "next";
import Link from "next/link";
import { and, count, desc, eq, ilike, or, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { formatDate } from "@/lib/format";
import { PAY_METHOD, PAY_STATUS, type PayMethod, type PayStatus } from "@/lib/payment-rules";
import { formatMad } from "@/lib/pricing";

export const metadata: Metadata = { title: "Paiements clients" };
const PAGE_SIZE = 50;

export default async function PaymentsPage({ searchParams }: PageProps<"/finance/encaissements">) {
  const me = await requirePermission("payments", "view");
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const statut = typeof sp.statut === "string" && (sp.statut in PAY_STATUS || sp.statut === "tous") ? sp.statut : "tous";
  const page = Math.max(1, Number(sp.page) || 1);
  const where: SQL[] = [];
  if (statut !== "tous") where.push(eq(schema.customerPayment.status, statut));
  if (q) where.push(or(ilike(schema.customerPayment.number, `%${q}%`), ilike(schema.customerPayment.reference, `%${q}%`), ilike(schema.customer.name, `%${q}%`))!);
  const cond = where.length ? and(...where) : undefined;
  const [{ total }] = await db.select({ total: count() }).from(schema.customerPayment).innerJoin(schema.customer, eq(schema.customer.id, schema.customerPayment.customerId)).where(cond);
  const rows = await db
    .select({ p: schema.customerPayment, customer: schema.customer.name, account: schema.paymentAccount.name })
    .from(schema.customerPayment)
    .innerJoin(schema.customer, eq(schema.customer.id, schema.customerPayment.customerId))
    .innerJoin(schema.paymentAccount, eq(schema.paymentAccount.id, schema.customerPayment.accountId))
    .where(cond)
    .orderBy(desc(schema.customerPayment.id))
    .limit(PAGE_SIZE)
    .offset((page - 1) * PAGE_SIZE);
  const customers = can(me, "payments", "create") ? await db.select({ id: schema.customer.id, code: schema.customer.code, name: schema.customer.name }).from(schema.customer).where(eq(schema.customer.active, true)).orderBy(schema.customer.name) : [];
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const link = (p: Record<string, string>) => `/finance/encaissements?${new URLSearchParams({ ...(q && { q }), ...(statut !== "tous" && { statut }), ...p })}`;
  const tabs: [string, string][] = [["tous", "Tous"], ...Object.entries(PAY_STATUS).map(([k, v]) => [k, v.label] as [string, string])];

  return (
    <>
      <PageHeader
        eyebrow="Finance"
        title="Paiements clients"
        description="Chaque paiement est rattaché à un compte ou à une caisse et réparti sur une ou plusieurs factures. Chèques et effets : reçu, remis en banque, encaissé ou impayé."
        actions={
          <Link href="/finance/comptes" className="btn btn-ghost">
            Comptes et caisses
          </Link>
        }
      />
      {customers.length > 0 && (
        <form action="/finance/encaissements/nouveau" className="card mb-4 flex flex-wrap items-end gap-3 p-4">
          <label className="field min-w-[260px] flex-1">
            <span>Enregistrer un paiement de</span>
            <select className="input" name="client" required>
              <option value="">Choisir le client…</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} · {c.name}
                </option>
              ))}
            </select>
          </label>
          <button className="btn btn-primary">Continuer</button>
        </form>
      )}
      <nav className="mb-4 flex flex-wrap gap-2">
        {tabs.map(([k, label]) => (
          <Link key={k} href={`/finance/encaissements?${new URLSearchParams({ ...(q && { q }), ...(k !== "tous" && { statut: k }) })}`} className={`btn ${statut === k ? "btn-primary" : "btn-ghost"}`}>
            {label}
          </Link>
        ))}
      </nav>
      <form className="card mb-6 flex flex-wrap items-end gap-3 p-4">
        {statut !== "tous" && <input type="hidden" name="statut" value={statut} />}
        <label className="field min-w-[260px] flex-1">
          <span>Rechercher (numéro, référence, client)</span>
          <input className="input" name="q" defaultValue={q} />
        </label>
        <button className="btn">Rechercher</button>
      </form>
      <div className="card overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>Paiement</th>
              <th>Client</th>
              <th>Date</th>
              <th>Moyen</th>
              <th>Compte</th>
              <th className="text-right">Montant</th>
              <th>État</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={7} className="text-text-3">
                  Aucun paiement.
                </td>
              </tr>
            )}
            {rows.map(({ p, customer, account }) => (
              <tr key={p.id}>
                <td className="whitespace-nowrap font-mono text-sm">
                  <Link href={`/finance/encaissements/${p.id}`} className="hover:text-accent">
                    {p.number}
                  </Link>
                  {p.reference && <span className="block font-sans text-xs text-text-3">{p.reference}</span>}
                </td>
                <td>{customer}</td>
                <td className="whitespace-nowrap text-text-2">{formatDate(p.paymentDate)}</td>
                <td>{PAY_METHOD[p.method as PayMethod] ?? p.method}</td>
                <td className="text-text-2">{account}</td>
                <td className="text-right">{formatMad(p.amount)}</td>
                <td>
                  <span className={`badge ${PAY_STATUS[p.status as PayStatus]?.tone ?? ""}`}>{PAY_STATUS[p.status as PayStatus]?.label ?? p.status}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="mt-4 flex items-center justify-between text-sm text-text-2">
          <span>
            {total} paiement(s) · page {page} / {pages}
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
