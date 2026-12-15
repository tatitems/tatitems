import { and, eq, gte, ilike, lte, or, type SQL } from "drizzle-orm";
import { schema } from "@/db";
import { isExpenseStatus, periodBounds } from "@/lib/expense-types";

/** Filtres de la liste des charges (mois, année, catégorie, statut, recherche), partagés avec l'export Excel. */
export function expenseFilters(sp: Record<string, string | string[] | undefined>) {
  const get = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string).trim() : "");
  const periode = /^\d{4}(-(0[1-9]|1[0-2]))?$/.test(get("periode")) ? get("periode") : "";
  const categorie = /^\d+$/.test(get("categorie")) ? get("categorie") : "";
  const statut = isExpenseStatus(get("statut")) || get("statut") === "apayer" ? get("statut") : "";
  const q = get("q").slice(0, 80);
  const where: SQL[] = [];
  if (periode) {
    const [a, b] = periodBounds(periode);
    where.push(gte(schema.expense.expenseDate, a), lte(schema.expense.expenseDate, b));
  }
  if (categorie) where.push(eq(schema.expense.categoryId, Number(categorie)));
  if (statut === "apayer") where.push(or(eq(schema.expense.status, "unpaid"), eq(schema.expense.status, "partial"))!);
  else if (statut) where.push(eq(schema.expense.status, statut));
  if (q) where.push(or(ilike(schema.expense.number, `%${q}%`), ilike(schema.expense.label, `%${q}%`), ilike(schema.expense.payee, `%${q}%`), ilike(schema.supplier.tradeName, `%${q}%`))!);
  return { periode, categorie, statut, q, cond: where.length ? and(...where) : undefined };
}
