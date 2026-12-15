import type { Metadata } from "next";
import Link from "next/link";
import { asc, desc, eq, ne, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { EXPENSE_STATUS } from "@/lib/expense-types";
import { generateRecurring } from "@/lib/expenses";
import { formatDate } from "@/lib/format";
import { todayMorocco } from "@/lib/lots";
import { formatMoney } from "@/lib/purchase";
import { ExpenseBadge } from "./expense-badge";
import { expenseFilters } from "./filters";

export const metadata: Metadata = { title: "Charges" };
const mad = (v: string | number) => formatMoney(v, "MAD");

export default async function ExpensesPage({ searchParams }: PageProps<"/finance/charges">) {
  const me = await requirePermission("expenses", "view");
  // Charges récurrentes échues (loyer, abonnements) : générées ici, une fois par mois couvert.
  const gen = await db.transaction(async (tx) => {
    const r = await generateRecurring(tx);
    if (r.created.length) {
      await writeAudit(tx, me, { action: "generate", entity: "expense", entityId: "", summary: `Charges récurrentes générées : ${r.created.map((c) => `${c.number} ${c.label}`).join(", ")}` });
    }
    return r;
  });
  const sp = await searchParams;
  const f = expenseFilters(sp);
  const rows = await db
    .select({ e: schema.expense, category: schema.expenseCategory.name, supplier: schema.supplier.tradeName })
    .from(schema.expense)
    .innerJoin(schema.expenseCategory, eq(schema.expenseCategory.id, schema.expense.categoryId))
    .leftJoin(schema.supplier, eq(schema.supplier.id, schema.expense.supplierId))
    .where(f.cond)
    .orderBy(desc(schema.expense.expenseDate), desc(schema.expense.id))
    .limit(300);
  const [tot] = await db
    .select({
      ht: sql<string>`coalesce(sum(${schema.expense.amountHt}) filter (where ${ne(schema.expense.status, "cancelled")}), 0)`,
      ttc: sql<string>`coalesce(sum(${schema.expense.amountTtc}) filter (where ${ne(schema.expense.status, "cancelled")}), 0)`,
      paid: sql<string>`coalesce(sum(${schema.expense.paidAmount}) filter (where ${ne(schema.expense.status, "cancelled")}), 0)`,
      n: sql<number>`count(*)::int`,
    })
    .from(schema.expense)
    .leftJoin(schema.supplier, eq(schema.supplier.id, schema.expense.supplierId))
    .where(f.cond);
  const [late] = await db
    .select({ n: sql<number>`count(*)::int`, rest: sql<string>`coalesce(sum(${schema.expense.amountTtc} - ${schema.expense.paidAmount}), 0)` })
    .from(schema.expense)
    .where(sql`${schema.expense.status} in ('unpaid', 'partial') and ${schema.expense.dueDate} < ${todayMorocco()}`);
  const categories = await db.select().from(schema.expenseCategory).orderBy(asc(schema.expenseCategory.name));
  const qs = new URLSearchParams(Object.entries({ periode: f.periode, categorie: f.categorie, statut: f.statut, q: f.q }).filter(([, v]) => v) as [string, string][]);
  const month = todayMorocco().slice(0, 7);

  return (
    <>
      <PageHeader
        eyebrow="Finance"
        title="Charges"
        description="Dépenses de fonctionnement : saisie, justificatifs, règlements totaux ou partiels, charges récurrentes."
        actions={
          <>
            <Link href="/finance/charges/analyse" className="btn btn-ghost">
              Comparer les périodes
            </Link>
            <Link href="/finance/charges/recurrentes" className="btn btn-ghost">
              Récurrentes et catégories
            </Link>
            {can(me, "expenses", "export") && (
              <a href={`/api/export/charges?${qs}`} className="btn btn-ghost">
                Exporter (Excel)
              </a>
            )}
            {can(me, "expenses", "create") && (
              <Link href="/finance/charges/nouvelle" className="btn btn-primary">
                Nouvelle charge
              </Link>
            )}
          </>
        }
      />
      {gen.created.length > 0 && (
        <p className="card mb-4 p-4 text-sm">
          {gen.created.length} charge(s) récurrente(s) générée(s) : {gen.created.map((c) => c.number).join(", ")}.
        </p>
      )}
      {gen.skipped.length > 0 && <p className="card mb-4 p-4 text-sm text-text-2">Non générées (exercice non ouvert dans Paramètres) : {gen.skipped.join(" ; ")}.</p>}
      {late.n > 0 && (
        <Link href="/finance/charges?statut=apayer" className="card mb-6 block p-4 text-sm hover:border-accent">
          <strong className="text-accent">{late.n}</strong> charge(s) en retard de paiement, {mad(late.rest)} restant à payer.
        </Link>
      )}

      <form className="card mb-6 flex flex-wrap items-end gap-3 p-4">
        <label className="field">
          <span>Période (mois ou année)</span>
          <input className="input" name="periode" defaultValue={f.periode} placeholder={`${month} ou ${month.slice(0, 4)}`} pattern="\d{4}(-\d{2})?" />
        </label>
        <label className="field">
          <span>Catégorie</span>
          <select className="input" name="categorie" defaultValue={f.categorie}>
            <option value="">Toutes</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Statut</span>
          <select className="input" name="statut" defaultValue={f.statut}>
            <option value="">Tous</option>
            <option value="apayer">À payer (y compris en partie)</option>
            {Object.entries(EXPENSE_STATUS).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field min-w-[220px] flex-1">
          <span>Rechercher (n°, intitulé, bénéficiaire)</span>
          <input className="input" name="q" defaultValue={f.q} />
        </label>
        <button className="btn">Filtrer</button>
        <Link href="/finance/charges" className="btn btn-ghost">
          Effacer
        </Link>
      </form>

      <p className="mb-3 text-sm text-text-2">
        {tot.n} charge(s) · HT {mad(tot.ht)} · TTC {mad(tot.ttc)} · payé {mad(tot.paid)} · reste {mad(Number(tot.ttc) - Number(tot.paid))} (hors annulées)
      </p>
      <div className="card overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>N°</th>
              <th>Date</th>
              <th>Intitulé</th>
              <th>Catégorie</th>
              <th>Bénéficiaire</th>
              <th>Échéance</th>
              <th className="text-right">TTC</th>
              <th className="text-right">Reste</th>
              <th>Statut</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={9} className="text-text-3">
                  Aucune charge.
                </td>
              </tr>
            )}
            {rows.map(({ e, category, supplier }) => (
              <tr key={e.id}>
                <td className="font-mono text-sm">
                  <Link href={`/finance/charges/${e.id}`} className="hover:text-accent">
                    {e.number}
                  </Link>
                </td>
                <td className="text-text-2">{formatDate(e.expenseDate)}</td>
                <td>
                  {e.label}
                  {e.cashAlert && <span className="badge ml-2">Espèces &gt; plafond</span>}
                </td>
                <td className="text-text-2">{category}</td>
                <td className="text-text-2">{supplier ?? (e.payee || "—")}</td>
                <td className="text-text-2">{e.dueDate ? formatDate(e.dueDate) : "—"}</td>
                <td className="whitespace-nowrap text-right">{mad(e.amountTtc)}</td>
                <td className="whitespace-nowrap text-right">{e.status === "cancelled" ? "—" : mad(Number(e.amountTtc) - Number(e.paidAmount))}</td>
                <td>
                  <ExpenseBadge status={e.status} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
