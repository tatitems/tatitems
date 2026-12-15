import type { Metadata } from "next";
import Link from "next/link";
import { and, asc, gte, lte, ne, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/authz";
import { comparePeriods, periodBounds } from "@/lib/expense-types";
import { todayMorocco } from "@/lib/lots";
import { formatMoney } from "@/lib/purchase";

export const metadata: Metadata = { title: "Comparaison des charges" };

async function byCategory(period: string) {
  const [a, b] = periodBounds(period);
  const rows = await db
    .select({ id: schema.expense.categoryId, ht: sql<string>`sum(${schema.expense.amountHt})` })
    .from(schema.expense)
    .where(and(gte(schema.expense.expenseDate, a), lte(schema.expense.expenseDate, b), ne(schema.expense.status, "cancelled")))
    .groupBy(schema.expense.categoryId);
  return new Map(rows.map((r) => [r.id, Number(r.ht)]));
}

const pct = (a: number, b: number) => (b ? `${a >= b ? "+" : ""}${(((a - b) / b) * 100).toLocaleString("fr-MA", { maximumFractionDigits: 1 })} %` : a ? "nouveau" : "—");

/** Comparaison des charges HT par catégorie : période choisie, période précédente et même période un an plus tôt. */
export default async function ExpenseAnalysisPage({ searchParams }: PageProps<"/finance/charges/analyse">) {
  await requirePermission("expenses", "view");
  const raw = (await searchParams).periode;
  const period = typeof raw === "string" && /^\d{4}(-(0[1-9]|1[0-2]))?$/.test(raw) ? raw : todayMorocco().slice(0, 7);
  const { previous, lastYear } = comparePeriods(period);
  const yearly = /^\d{4}$/.test(period);
  const [cur, prev, ly] = await Promise.all([byCategory(period), byCategory(previous), yearly ? Promise.resolve(null) : byCategory(lastYear)]);
  const cats = await db.select().from(schema.expenseCategory).orderBy(asc(schema.expenseCategory.name));
  const rows = cats.filter((c) => cur.has(c.id) || prev.has(c.id) || ly?.has(c.id));
  const sum = (m: Map<number, number> | null) => (m ? [...m.values()].reduce((s, v) => s + v, 0) : 0);
  const mad = (v: number) => formatMoney(v, "MAD");

  return (
    <>
      <PageHeader
        eyebrow="Charges"
        title="Comparaison des périodes"
        description="Montants HT par catégorie, charges annulées exclues."
        actions={
          <Link href="/finance/charges" className="btn btn-ghost">
            Retour aux charges
          </Link>
        }
      />
      <form className="card mb-6 flex flex-wrap items-end gap-3 p-4">
        <label className="field">
          <span>Période (AAAA-MM ou AAAA)</span>
          <input className="input" name="periode" defaultValue={period} pattern="\d{4}(-\d{2})?" />
        </label>
        <button className="btn">Comparer</button>
      </form>
      <div className="card overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>Catégorie</th>
              <th className="text-right">{period}</th>
              <th className="text-right">{previous}</th>
              <th className="text-right">Écart</th>
              {!yearly && <th className="text-right">{lastYear}</th>}
              {!yearly && <th className="text-right">Écart sur un an</th>}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="text-text-3">
                  Aucune charge sur ces périodes.
                </td>
              </tr>
            )}
            {rows.map((c) => {
              const a = cur.get(c.id) ?? 0;
              const b = prev.get(c.id) ?? 0;
              const y = ly?.get(c.id) ?? 0;
              return (
                <tr key={c.id}>
                  <td>
                    <Link href={`/finance/charges?${new URLSearchParams({ periode: period, categorie: String(c.id) })}`} className="hover:text-accent">
                      {c.name}
                    </Link>
                  </td>
                  <td className="whitespace-nowrap text-right">{mad(a)}</td>
                  <td className="whitespace-nowrap text-right text-text-2">{mad(b)}</td>
                  <td className="whitespace-nowrap text-right">{pct(a, b)}</td>
                  {!yearly && <td className="whitespace-nowrap text-right text-text-2">{mad(y)}</td>}
                  {!yearly && <td className="whitespace-nowrap text-right">{pct(a, y)}</td>}
                </tr>
              );
            })}
            {rows.length > 0 && (
              <tr className="font-medium">
                <td>Total</td>
                <td className="whitespace-nowrap text-right">{mad(sum(cur))}</td>
                <td className="whitespace-nowrap text-right">{mad(sum(prev))}</td>
                <td className="whitespace-nowrap text-right">{pct(sum(cur), sum(prev))}</td>
                {!yearly && <td className="whitespace-nowrap text-right">{mad(sum(ly))}</td>}
                {!yearly && <td className="whitespace-nowrap text-right">{pct(sum(cur), sum(ly))}</td>}
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}
