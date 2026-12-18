import Link from "next/link";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { PageHeader } from "@/components/page-header";
import { can, requireUser } from "@/lib/authz";
import { isPeriod, PERIODS, periodRange, addDays } from "@/lib/period";
import { todayMorocco } from "@/lib/lots";
import { expiryAlertDays } from "@/lib/settings";
import { formatMad } from "@/lib/pricing";

const num = (v: unknown) => Number(v ?? 0);
const q = async <T,>(query: ReturnType<typeof sql>) => (await db.execute(query)).rows as T[];
const one = async <T,>(query: ReturnType<typeof sql>) => (await q<T>(query))[0];

function Kpi({ label, value, hint, href }: { label: string; value: string; hint?: string; href?: string }) {
  const body = (
    <div className="card h-full p-5">
      <p className="eyebrow">{label}</p>
      <p className="mt-1 text-xl font-semibold">{value}</p>
      {hint && <p className="text-xs text-text-3">{hint}</p>}
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

/** Barres comparées par mois (CSS seul) : deux séries, échelle commune. */
function Bars({ rows, a, b }: { rows: { m: string; a: number; b: number }[]; a: string; b: string }) {
  const max = Math.max(1, ...rows.flatMap((r) => [r.a, r.b]));
  return (
    <div>
      <div className="flex h-40 items-end gap-2">
        {rows.map((r) => (
          <div key={r.m} className="flex h-full flex-1 items-end justify-center gap-0.5" title={`${r.m} · ${a} ${formatMad(r.a)} · ${b} ${formatMad(r.b)}`}>
            <div className="w-1/2 rounded-t bg-accent" style={{ height: `${(r.a / max) * 100}%` }} />
            <div className="w-1/2 rounded-t bg-text-3/50" style={{ height: `${(r.b / max) * 100}%` }} />
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-2 text-center text-[11px] text-text-3">
        {rows.map((r) => (
          <span key={r.m} className="flex-1">
            {r.m.slice(5)}
          </span>
        ))}
      </div>
      <p className="mt-2 text-xs text-text-2">
        <span className="mr-3">
          <span className="mr-1 inline-block h-2 w-2 rounded-sm bg-accent" />
          {a}
        </span>
        <span>
          <span className="mr-1 inline-block h-2 w-2 rounded-sm bg-text-3/50" />
          {b}
        </span>
      </p>
    </div>
  );
}

export default async function DashboardPage({ searchParams }: PageProps<"/">) {
  const user = await requireUser();
  const sp = await searchParams;
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const today = todayMorocco();
  const key = str("periode") && isPeriod(str("periode")!) ? (str("periode") as keyof typeof PERIODS) : "month";
  const { from, to } = periodRange(key, today, str("du"), str("au"));
  const sales = can(user, "invoicing");
  const money = can(user, "payments");
  const buy = can(user, "purchases");
  const stock = can(user, "stock");
  const costs = user.permissions.has("special:costs");
  const crm = can(user, "crm");

  const cards: React.ReactNode[] = [];
  const charts: React.ReactNode[] = [];

  if (sales) {
    // CA = factures validées ou envoyées moins avoirs validés, hors taxes, à la date de la facture.
    const ca = (a: string, b: string) => sql`(select coalesce(sum(case when kind = 'credit_note' then -total_ht else total_ht end), 0) from sales_invoice where kind in ('invoice', 'credit_note') and status in ('validated', 'sent') and invoice_date between ${a} and ${b})`;
    const r = await one<{ period: string; month: string; year: string; receivable: string; late: string; active: string }>(sql`select ${ca(from, to)} as period, ${ca(today.slice(0, 8) + "01", today)} as month, ${ca(today.slice(0, 4) + "-01-01", today)} as year,
      (select coalesce(sum(total_ttc - paid_amount), 0) from sales_invoice where kind = 'invoice' and status in ('validated', 'sent')) as receivable,
      (select coalesce(sum(total_ttc - paid_amount), 0) from sales_invoice where kind = 'invoice' and status in ('validated', 'sent') and due_date < ${today}) as late,
      (select count(distinct customer_id) from sales_invoice where kind = 'invoice' and status in ('validated', 'sent') and invoice_date >= ${addDays(today, -365)}) as active`);
    const o = await one<{ quotes: string; orders: string }>(sql`select (select count(*) from quote where status in ('pending', 'approved', 'sent')) as quotes, (select count(*) from sales_order where status in ('confirmed', 'preparing', 'partial')) as orders`);
    cards.push(
      <Kpi key="ca" label="Chiffre d'affaires HT" value={formatMad(num(r.period))} hint={`${from} au ${to}`} href="/ventes/factures" />,
      <Kpi key="cam" label="CA du mois en cours" value={formatMad(num(r.month))} hint={`année : ${formatMad(num(r.year))}`} />,
      <Kpi key="rec" label="Créances clients" value={formatMad(num(r.receivable))} hint={`dont en retard : ${formatMad(num(r.late))}`} href="/ventes/factures" />,
      <Kpi key="act" label="Clients actifs" value={String(num(r.active))} hint="au moins une facture sur 12 mois" href="/crm/clients" />,
      <Kpi key="dev" label="Devis en attente" value={String(num(o.quotes))} href="/ventes/devis" />,
      <Kpi key="cmd" label="Commandes en cours" value={String(num(o.orders))} href="/ventes/commandes" />,
    );
    const months = await q<{ m: string; ca: string; ach: string }>(sql`
      select to_char(g, 'YYYY-MM') as m,
        (select coalesce(sum(case when kind = 'credit_note' then -total_ht else total_ht end), 0) from sales_invoice where kind in ('invoice', 'credit_note') and status in ('validated', 'sent') and date_trunc('month', invoice_date) = g) as ca,
        (select coalesce(sum(total_ht_mad), 0) from purchase_order where status not in ('draft', 'cancelled') and date_trunc('month', order_date) = g) as ach
      from generate_series(date_trunc('month', ${today}::date) - interval '11 months', date_trunc('month', ${today}::date), interval '1 month') g order by g`);
    charts.push(
      <section key="m" className="card p-5">
        <p className="eyebrow mb-3">{buy ? "Ventes comparées aux achats (12 mois, HT)" : "Chiffre d'affaires mensuel (12 mois, HT)"}</p>
        <Bars rows={months.map((x) => ({ m: x.m, a: num(x.ca), b: buy ? num(x.ach) : 0 }))} a="Ventes" b={buy ? "Achats" : ""} />
      </section>,
    );
    const top = await q<{ designation: string; qty: string; ht: string }>(sql`
      select coalesce(p.designation, l.designation) as designation, sum(case when i.kind = 'credit_note' then -l.quantity else l.quantity end) as qty, sum(case when i.kind = 'credit_note' then -l.line_ht else l.line_ht end) as ht
      from sales_invoice_line l join sales_invoice i on i.id = l.invoice_id left join product p on p.id = l.product_id
      where i.kind in ('invoice', 'credit_note') and i.status in ('validated', 'sent') and i.invoice_date between ${from} and ${to} and l.line_ht > 0
      group by 1 order by sum(case when i.kind = 'credit_note' then -l.line_ht else l.line_ht end) desc limit 10`);
    charts.push(
      <section key="t" className="card p-5">
        <p className="eyebrow mb-3">Top 10 des produits vendus (période)</p>
        {top.length === 0 ? (
          <p className="text-sm text-text-3">Aucune vente sur la période.</p>
        ) : (
          <table className="table">
            <tbody>
              {top.map((t) => (
                <tr key={t.designation}>
                  <td>{t.designation}</td>
                  <td className="text-right text-text-2">{num(t.qty)}</td>
                  <td className="text-right">{formatMad(num(t.ht))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>,
    );
  }
  if (buy) {
    const r = await one<{ buy: string; exp: string; debt: string }>(sql`select
      (select coalesce(sum(total_ht_mad), 0) from purchase_order where status not in ('draft', 'cancelled') and order_date between ${from} and ${to}) as buy,
      (select coalesce(sum(amount_ttc), 0) from expense where status <> 'cancelled' and expense_date between ${from} and ${to}) as exp,
      (select coalesce(sum((i.total_ttc - coalesce(x.paid, 0)) * i.exchange_rate), 0) from supplier_invoice i
        left join lateral (select sum(a.amount) paid from supplier_payment_allocation a join supplier_payment p on p.id = a.payment_id where a.invoice_id = i.id and p.status <> 'cancelled') x on true where i.status = 'approved') as debt`);
    cards.push(
      <Kpi key="ach" label="Achats HT (période)" value={formatMad(num(r.buy))} href="/achats/commandes" />,
      <Kpi key="chg" label="Charges TTC (période)" value={formatMad(num(r.exp))} href="/finance/charges" />,
      <Kpi key="det" label="Dettes fournisseurs" value={formatMad(num(r.debt))} hint="factures « bon à payer »" href="/finance/decaissements" />,
    );
  }
  if (money) {
    const r = await one<{ got: string; wait: string; pend: string }>(sql`select
      (select coalesce(sum(amount), 0) from customer_payment where status in ('received', 'deposited', 'cashed') and payment_date between ${from} and ${to}) as got,
      (select coalesce(sum(amount), 0) from customer_payment where status in ('received', 'deposited')) as wait,
      (select count(*) from supplier_payment where status = 'pending') as pend`);
    cards.push(
      <Kpi key="got" label="Paiements reçus (période)" value={formatMad(num(r.got))} hint={`chèques et effets en attente : ${formatMad(num(r.wait))}`} href="/finance/encaissements" />,
      <Kpi key="pend" label="Paiements fournisseurs à valider" value={String(num(r.pend))} href="/finance/decaissements" />,
    );
  }
  if (stock) {
    const days = await expiryAlertDays();
    const r = await one<{ value: string; out: string; low: string; exp: string }>(sql`with s as (select p.id, p.min_stock, p.avg_cost, coalesce(sum(b.qty), 0) as qty from product p left join stock_balance b on b.product_id = p.id group by p.id)
      select (select coalesce(sum(qty * avg_cost), 0) from s) as value,
        (select count(*) from s where qty <= 0 and min_stock > 0) as out,
        (select count(*) from s where qty > 0 and min_stock > 0 and qty <= min_stock) as low,
        (select count(distinct l.id) from stock_lot l join stock_balance b on b.lot_id = l.id and b.qty > 0 where l.expiry_date is not null and l.expiry_date <= ${addDays(today, days)}) as exp`);
    if (costs) cards.push(<Kpi key="val" label="Valeur du stock" value={formatMad(num(r.value))} hint="au coût moyen" href="/stock" />);
    cards.push(
      <Kpi key="out" label="Produits en rupture" value={String(num(r.out))} hint="stock à zéro, seuil minimum défini" href="/stock" />,
      <Kpi key="low" label="Proches du seuil minimum" value={String(num(r.low))} href="/stock" />,
      <Kpi key="exp" label={`Lots expirant sous ${days} jours`} value={String(num(r.exp))} href="/stock/lots" />,
    );
  }
  if (crm) {
    const r = await one<{ pros: string; todo: string; late: string }>(sql`select (select count(*) from prospect where status = 'open') as pros,
      (select count(*) from activity where status = 'open' and due_date = ${today}) as todo,
      (select count(*) from activity where status = 'open' and due_date < ${today}) as late`);
    cards.push(
      <Kpi key="pros" label="Prospects ouverts" value={String(num(r.pros))} href="/crm/prospects" />,
      <Kpi key="todo" label="Activités du jour" value={String(num(r.todo))} hint={`en retard : ${num(r.late)}`} href="/crm/activites" />,
    );
  }

  const adminCards = [
    { href: "/administration/utilisateurs", label: "Utilisateurs", ok: can(user, "users") },
    { href: "/administration/roles", label: "Rôles et permissions", ok: can(user, "users") },
    { href: "/administration/parametres", label: "Paramètres", ok: can(user, "settings") },
    { href: "/administration/journal", label: "Journal d'activité", ok: can(user, "audit") },
  ].filter((c) => c.ok);
  const link = (k: string) => `/?periode=${k}`;

  return (
    <>
      <PageHeader eyebrow="Tableau de bord" title={`Bonjour ${user.name.split(" ")[0]}`} description="Ce que vous avez le droit de voir, sur la période choisie." />
      <nav className="mb-2 flex flex-wrap gap-2">
        {(Object.entries(PERIODS) as [keyof typeof PERIODS, string][])
          .filter(([k]) => k !== "custom")
          .map(([k, label]) => (
            <Link key={k} href={link(k)} className={`btn ${key === k ? "btn-primary" : "btn-ghost"}`}>
              {label}
            </Link>
          ))}
      </nav>
      <form action="/" className="mb-6 flex flex-wrap items-end gap-2">
        <input type="hidden" name="periode" value="custom" />
        <label className="field">
          <span>Du</span>
          <input className="input" type="date" name="du" defaultValue={from} />
        </label>
        <label className="field">
          <span>Au</span>
          <input className="input" type="date" name="au" defaultValue={to} />
        </label>
        <button className={`btn ${key === "custom" ? "btn-primary" : "btn-ghost"}`}>Appliquer</button>
      </form>
      {cards.length === 0 ? (
        <p className="text-text-2">Aucun indicateur n&apos;est ouvert à votre rôle.</p>
      ) : (
        <section className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{cards}</section>
      )}
      {charts.length > 0 && <section className="mb-8 grid gap-4 lg:grid-cols-2">{charts}</section>}
      {adminCards.length > 0 && (
        <section className="grid gap-3 sm:grid-cols-4">
          {adminCards.map((c) => (
            <Link key={c.href} href={c.href} className="card p-4 text-sm hover:border-accent">
              {c.label}
            </Link>
          ))}
        </section>
      )}
    </>
  );
}
