import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/authz";
import { todayMorocco } from "@/lib/lots";
import { saveExpense } from "../actions";
import { ExpenseFields } from "../expense-fields";
import { expenseFormData } from "../form-data";

export const metadata: Metadata = { title: "Nouvelle charge" };

export default async function NewExpensePage() {
  const me = await requirePermission("expenses", "create");
  const data = await expenseFormData();
  return (
    <>
      <PageHeader
        eyebrow="Charges"
        title="Nouvelle charge"
        description="Frais de fonctionnement. Les frais de douane et de transit d'une importation de marchandises vont dans le dossier d'import, pas ici."
        actions={
          <Link href="/finance/charges" className="btn btn-ghost">
            Retour
          </Link>
        }
      />
      <ActionForm action={saveExpense.bind(null, null)} submitLabel="Enregistrer la charge" className="card grid max-w-[1100px] gap-4 p-6 sm:grid-cols-2 xl:grid-cols-3">
        <ExpenseFields data={data} today={todayMorocco()} meId={me.id} />
      </ActionForm>
    </>
  );
}
