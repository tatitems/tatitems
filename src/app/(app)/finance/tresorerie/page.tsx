import type { Metadata } from "next";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/authz";
import { formatMad } from "@/lib/pricing";
import { todayMorocco } from "@/lib/lots";

export const metadata: Metadata = { title: "Trésorerie" };

type Acc = { id: number; name: string; kind: string; cashed: string; waiting: string; out: string; pending: string };

/** Date ISO du jour + n jours (jour civil marocain, sans heure). */
const plus = (day: string, n: number) => new Date(Date.parse(day + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);

export default async function TreasuryPage() {
  await requirePermission("payments", "view");
  const today = todayMorocco();
  // Un virement ou un paiement en espèces est « encaissé » ; seuls chèques et effets passent par « reçu » puis « remis en banque ».
  const accounts = (
    await db.execute(sql`
      select a.id, a.name, a.kind,
        coalesce((select sum(p.amount) from customer_payment p where p.account_id = a.id and p.status = 'cashed'), 0) as cashed,
        coalesce((select sum(p.amount) from customer_payment p where p.account_id = a.id and p.status in ('received', 'deposited')), 0) as waiting,
        coalesce((select sum(p.amount_mad) from supplier_payment p where p.account_id = a.id and p.status = 'paid'), 0) as out,
        coalesce((select sum(p.amount_mad) from supplier_payment p where p.account_id = a.id and p.status = 'pending'), 0) as pending
      from payment_account a where a.active order by a.kind desc, a.name`)
  ).rows as Acc[];
  const horizon = plus(today, 30);
  const [due] = (
    await db.execute(sql`
      select
        coalesce((select sum(total_ttc - paid_amount) from sales_invoice where kind = 'invoice' and status in ('validated', 'sent') and due_date <= ${horizon}), 0) as receivable,
        coalesce((select sum(total_ttc - paid_amount) from sales_invoice where kind = 'invoice' and status in ('validated', 'sent') and due_date < ${today}), 0) as late,
        coalesce((select sum((i.total_ttc - coalesce(x.paid, 0)) * i.exchange_rate) from supplier_invoice i
          left join lateral (select sum(a.amount) paid from supplier_payment_allocation a join supplier_payment p on p.id = a.payment_id where a.invoice_id = i.id and p.status <> 'cancelled') x on true
          where i.status = 'approved' and coalesce(i.due_date, ${today}) <= ${horizon}), 0) as payable`)
  ).rows as { receivable: string; late: string; payable: string }[];
  const num = (v: string) => Number(v);
  const total = accounts.reduce((s, a) => s + num(a.cashed) - num(a.out), 0);
  return (
    <>
      <PageHeader eyebrow="Finance" title="Trésorerie" description="Mouvements par compte et par caisse : encaissements clients moins paiements fournisseurs. Les charges ne sont pas encore rattachées à un compte." />
      <div className="mb-4 grid gap-4 sm:grid-cols-3">
        <div className="card p-5">
          <p className="eyebrow">À encaisser sous 30 jours</p>
          <p className="mt-1 text-xl font-semibold">{formatMad(num(due.receivable))}</p>
          <p className="text-xs text-text-3">dont en retard : {formatMad(num(due.late))}</p>
        </div>
        <div className="card p-5">
          <p className="eyebrow">À payer sous 30 jours</p>
          <p className="mt-1 text-xl font-semibold">{formatMad(num(due.payable))}</p>
          <p className="text-xs text-text-3">factures fournisseurs « bon à payer »</p>
        </div>
        <div className="card p-5">
          <p className="eyebrow">Solde des comptes</p>
          <p className="mt-1 text-xl font-semibold">{formatMad(total)}</p>
          <p className="text-xs text-text-3">hors solde d&apos;ouverture</p>
        </div>
      </div>
      <div className="card overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>Compte</th>
              <th className="text-right">Encaissé</th>
              <th className="text-right">Payé aux fournisseurs</th>
              <th className="text-right">Solde</th>
              <th className="text-right">Chèques et effets en attente</th>
              <th className="text-right">Paiements à valider</th>
            </tr>
          </thead>
          <tbody>
            {accounts.map((a) => (
              <tr key={a.id}>
                <td>
                  {a.name}
                  <span className="block text-xs text-text-3">{a.kind === "cash" ? "Caisse" : "Banque"}</span>
                </td>
                <td className="text-right">{formatMad(num(a.cashed))}</td>
                <td className="text-right">{formatMad(num(a.out))}</td>
                <td className={`text-right font-medium ${num(a.cashed) - num(a.out) < 0 ? "text-err" : ""}`}>{formatMad(num(a.cashed) - num(a.out))}</td>
                <td className="text-right text-text-2">{formatMad(num(a.waiting))}</td>
                <td className="text-right text-text-2">{formatMad(num(a.pending))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
