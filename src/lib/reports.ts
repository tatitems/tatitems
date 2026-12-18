import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db";

export type Cell = string | number | null;
export type Table = { headers: { label: string; money?: boolean }[]; rows: Cell[][] };
type Ctx = { from: string; to: string; today: string };
type Report = { id: string; label: string; text: string; period: boolean; costs?: boolean; build: (c: Ctx) => Promise<Table> };

/** Les colonnes du SELECT sortent dans l'ordre des en-têtes ; numeric arrive en texte, on le convertit pour Excel. */
async function run(query: ReturnType<typeof sql>, headers: Table["headers"]): Promise<Table> {
  const raw = (await db.execute(query)).rows as Record<string, unknown>[];
  return { headers, rows: raw.map((r) => Object.values(r).map((v, i) => (headers[i].money ? Number(v ?? 0) : v == null ? null : String(v)))) };
}
const H = (label: string, money = false) => ({ label, money });
const NET = sql`case when i.kind = 'credit_note' then -1 else 1 end`;
const SOLD = sql`i.kind in ('invoice', 'credit_note') and i.status in ('validated', 'sent')`;

/** Âge d'une créance ou d'une dette : jours de retard sur l'échéance, par tranches (SFD 14). */
const aged = (day: string, due: ReturnType<typeof sql>, left: ReturnType<typeof sql>) => sql`
  coalesce(sum(${left}) filter (where ${due} >= ${day}), 0) as "nonechu",
  coalesce(sum(${left}) filter (where ${due} < ${day} and ${due} >= ${day}::date - 30), 0) as "t1",
  coalesce(sum(${left}) filter (where ${due} < ${day}::date - 30 and ${due} >= ${day}::date - 60), 0) as "t2",
  coalesce(sum(${left}) filter (where ${due} < ${day}::date - 60 and ${due} >= ${day}::date - 90), 0) as "t3",
  coalesce(sum(${left}) filter (where ${due} < ${day}::date - 90), 0) as "t4",
  coalesce(sum(${left}), 0) as "total"`;
const AGE_HEAD = [H("Non échu", true), H("0 à 30 jours", true), H("31 à 60 jours", true), H("61 à 90 jours", true), H("Plus de 90 jours", true), H("Total", true)];

export const REPORTS: Report[] = [
  {
    id: "ventes-produit",
    label: "Ventes par produit",
    text: "Quantités et chiffre d'affaires HT par produit, avoirs déduits.",
    period: true,
    build: ({ from, to }) =>
      run(
        sql`select coalesce(p.reference, '—') as c1, coalesce(p.designation, l.designation) as c2, sum(l.quantity * ${NET}) as c3, sum(l.line_ht * ${NET}) as c4
          from sales_invoice_line l join sales_invoice i on i.id = l.invoice_id left join product p on p.id = l.product_id
          where ${SOLD} and i.invoice_date between ${from} and ${to} and l.line_ht > 0 group by 1, 2 order by 4 desc`,
        [H("Référence"), H("Produit"), H("Quantité", true), H("CA HT", true)],
      ),
  },
  {
    id: "ventes-client",
    label: "Ventes par client",
    text: "Chiffre d'affaires HT par client, avoirs déduits.",
    period: true,
    build: ({ from, to }) =>
      run(
        sql`select c.code as c1, c.name as c2, count(*) filter (where i.kind = 'invoice') as c3, sum(i.total_ht * ${NET}) as c4
          from sales_invoice i join customer c on c.id = i.customer_id
          where ${SOLD} and i.invoice_date between ${from} and ${to} group by 1, 2 order by 4 desc`,
        [H("Code"), H("Client"), H("Factures", true), H("CA HT", true)],
      ),
  },
  {
    id: "balance-clients",
    label: "Balance âgée clients",
    text: "Créances non réglées par tranche de retard sur l'échéance, à la date du jour.",
    period: false,
    build: ({ today }) =>
      run(
        sql`select c.code as c1, c.name as c2, ${aged(today, sql`i.due_date`, sql`i.total_ttc - i.paid_amount`)}
          from sales_invoice i join customer c on c.id = i.customer_id
          where i.kind = 'invoice' and i.status in ('validated', 'sent') and i.total_ttc - i.paid_amount > 0.004 group by 1, 2 order by 8 desc`,
        [H("Code"), H("Client"), ...AGE_HEAD],
      ),
  },
  {
    id: "balance-fournisseurs",
    label: "Balance âgée fournisseurs",
    text: "Dettes « bon à payer » par tranche de retard sur l'échéance, en MAD, à la date du jour.",
    period: false,
    build: ({ today }) =>
      run(
        sql`select s.code as c1, s.trade_name as c2, ${aged(today, sql`coalesce(i.due_date, i.invoice_date)`, sql`(i.total_ttc - x.paid) * i.exchange_rate`)}
          from supplier_invoice i join supplier s on s.id = i.supplier_id
          cross join lateral (select coalesce(sum(a.amount), 0) paid from supplier_payment_allocation a join supplier_payment p on p.id = a.payment_id where a.invoice_id = i.id and p.status <> 'cancelled') x
          where i.status = 'approved' and i.total_ttc - x.paid > 0.004 group by 1, 2 order by 8 desc`,
        [H("Code"), H("Fournisseur"), ...AGE_HEAD],
      ),
  },
  {
    id: "tva",
    label: "TVA collectée et déductible",
    text: "TVA des factures de vente (avoirs déduits), des factures fournisseurs approuvées (en MAD) et des charges, par mois.",
    period: true,
    build: ({ from, to }) =>
      run(
        sql`with m as (
            select to_char(i.invoice_date, 'YYYY-MM') as mois, sum(i.total_tax * ${NET}) as coll, 0 as ded from sales_invoice i where ${SOLD} and i.invoice_date between ${from} and ${to} group by 1
            union all select to_char(s.invoice_date, 'YYYY-MM'), 0, sum(s.total_tax * s.exchange_rate) from supplier_invoice s where s.status = 'approved' and s.invoice_date between ${from} and ${to} group by 1
            union all select to_char(e.expense_date, 'YYYY-MM'), 0, sum(e.tax_amount) from expense e where e.status <> 'cancelled' and e.expense_date between ${from} and ${to} group by 1)
          select mois as c1, sum(coll) as c2, sum(ded) as c3, sum(coll) - sum(ded) as c4 from m group by 1 order by 1`,
        [H("Mois"), H("TVA collectée", true), H("TVA déductible", true), H("À payer (négatif : crédit)", true)],
      ),
  },
  {
    id: "achats-fournisseur",
    label: "Achats par fournisseur",
    text: "Commandes fournisseurs non annulées, HT en MAD.",
    period: true,
    build: ({ from, to }) =>
      run(
        sql`select s.code as c1, s.trade_name as c2, count(*) as c3, sum(o.total_ht_mad) as c4 from purchase_order o join supplier s on s.id = o.supplier_id
          where o.status not in ('draft', 'cancelled') and o.order_date between ${from} and ${to} group by 1, 2 order by 4 desc`,
        [H("Code"), H("Fournisseur"), H("Commandes", true), H("Achats HT (MAD)", true)],
      ),
  },
  {
    id: "charges-categorie",
    label: "Charges par catégorie",
    text: "Charges non annulées, TTC.",
    period: true,
    build: ({ from, to }) =>
      run(
        sql`select c.name as c1, count(*) as c2, sum(e.amount_ttc) as c3, sum(e.paid_amount) as c4 from expense e join expense_category c on c.id = e.category_id
          where e.status <> 'cancelled' and e.expense_date between ${from} and ${to} group by 1 order by 3 desc`,
        [H("Catégorie"), H("Charges", true), H("TTC", true), H("Payé", true)],
      ),
  },
  {
    id: "stock-valorisation",
    label: "Valorisation du stock",
    text: "Quantité en stock et valeur au coût moyen, par produit.",
    period: false,
    costs: true,
    build: () =>
      run(
        sql`select p.reference as c1, p.designation as c2, coalesce(sum(b.qty), 0) as c3, p.avg_cost as c4, coalesce(sum(b.qty), 0) * p.avg_cost as c5
          from product p left join stock_balance b on b.product_id = p.id group by p.id having coalesce(sum(b.qty), 0) <> 0 order by 5 desc`,
        [H("Référence"), H("Produit"), H("Quantité", true), H("Coût moyen", true), H("Valeur (MAD)", true)],
      ),
  },
];
export const reportById = (id: string) => REPORTS.find((r) => r.id === id);
