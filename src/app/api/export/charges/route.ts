import { desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { can, getCurrentUser } from "@/lib/authz";
import { buildExport } from "@/lib/excel";
import { EXPENSE_STATUS, isExpenseStatus } from "@/lib/expense-types";
import { todayMorocco } from "@/lib/lots";
import { expenseFilters } from "@/app/(app)/finance/charges/filters";

const n = (v: string | null) => (v == null ? null : Number(v));

/** Export Excel des charges, avec les filtres de la liste. */
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user || !user.twoFactorEnabled || !can(user, "expenses", "export")) return new Response("Accès refusé", { status: 403 });
  const f = expenseFilters(Object.fromEntries(new URL(req.url).searchParams));
  const rows = await db
    .select({ e: schema.expense, category: schema.expenseCategory.name, supplier: schema.supplier.tradeName, method: schema.paymentMethod.label })
    .from(schema.expense)
    .innerJoin(schema.expenseCategory, eq(schema.expenseCategory.id, schema.expense.categoryId))
    .leftJoin(schema.supplier, eq(schema.supplier.id, schema.expense.supplierId))
    .leftJoin(schema.paymentMethod, eq(schema.paymentMethod.code, schema.expense.paymentMethod))
    .where(f.cond)
    .orderBy(desc(schema.expense.expenseDate), desc(schema.expense.id));
  const headers = [
    { label: "N°", width: 18 },
    { label: "Date" },
    { label: "Intitulé", width: 36 },
    { label: "Catégorie", width: 26 },
    { label: "Fournisseur ou bénéficiaire", width: 28 },
    { label: "Échéance" },
    { label: "HT" },
    { label: "TVA" },
    { label: "TTC" },
    { label: "Payé" },
    { label: "Reste" },
    { label: "Moyen prévu" },
    { label: "Statut" },
    { label: "Espèces au-delà du plafond" },
    { label: "Responsable" },
    { label: "Commentaire", width: 30 },
  ];
  const data = rows.map(({ e, category, supplier, method }) => [
    e.number,
    e.expenseDate,
    e.label,
    category,
    supplier ?? e.payee,
    e.dueDate,
    n(e.amountHt),
    n(e.taxAmount),
    n(e.amountTtc),
    n(e.paidAmount),
    e.status === "cancelled" ? 0 : Math.round((Number(e.amountTtc) - Number(e.paidAmount)) * 100) / 100,
    method,
    isExpenseStatus(e.status) ? EXPENSE_STATUS[e.status].label : e.status,
    e.cashAlert ? "oui" : "non",
    e.responsibleName,
    e.comment,
  ]);
  const body = await buildExport("Charges", headers, data);
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="charges-${f.periode || todayMorocco()}.xlsx"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
