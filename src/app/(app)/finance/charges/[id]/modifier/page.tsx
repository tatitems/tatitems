import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/authz";
import { EXPENSE_EDITABLE, type ExpenseStatus } from "@/lib/expense-types";
import { todayMorocco } from "@/lib/lots";
import { saveExpense } from "../../actions";
import { ExpenseFields } from "../../expense-fields";
import { expenseFormData } from "../../form-data";

export const metadata: Metadata = { title: "Modifier la charge" };

export default async function EditExpensePage({ params }: PageProps<"/finance/charges/[id]/modifier">) {
  const me = await requirePermission("expenses", "edit");
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const [e] = await db.select().from(schema.expense).where(eq(schema.expense.id, id));
  if (!e) notFound();
  if (!EXPENSE_EDITABLE.includes(e.status as ExpenseStatus)) redirect(`/finance/charges/${id}`);
  const data = await expenseFormData();
  return (
    <>
      <PageHeader
        eyebrow="Charges"
        title={`Modifier ${e.number}`}
        description={e.fileKey ? "Un nouveau justificatif remplace l'ancien." : undefined}
        actions={
          <Link href={`/finance/charges/${id}`} className="btn btn-ghost">
            Retour
          </Link>
        }
      />
      <ActionForm action={saveExpense.bind(null, id)} submitLabel="Enregistrer" className="card grid max-w-[1100px] gap-4 p-6 sm:grid-cols-2 xl:grid-cols-3">
        <ExpenseFields data={data} today={todayMorocco()} meId={me.id} v={{ ...e, amountHt: e.amountHt, taxAmount: e.taxAmount }} />
      </ActionForm>
    </>
  );
}
