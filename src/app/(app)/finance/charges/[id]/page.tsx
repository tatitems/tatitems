import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm, Field, SelectField } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { EXPENSE_EDITABLE, type ExpenseStatus } from "@/lib/expense-types";
import { formatDate, formatDateTime } from "@/lib/format";
import { todayMorocco } from "@/lib/lots";
import { formatMoney } from "@/lib/purchase";
import { thresholdValue } from "@/lib/settings";
import { addExpensePayment, cancelExpense, removeExpensePayment } from "../actions";
import { ExpenseBadge } from "../expense-badge";

export const metadata: Metadata = { title: "Charge" };
const mad = (v: string | number) => formatMoney(v, "MAD");

export default async function ExpensePage({ params }: PageProps<"/finance/charges/[id]">) {
  const me = await requirePermission("expenses", "view");
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const [row] = await db
    .select({ e: schema.expense, category: schema.expenseCategory.name, supplier: schema.supplier.tradeName, method: schema.paymentMethod.label })
    .from(schema.expense)
    .innerJoin(schema.expenseCategory, eq(schema.expenseCategory.id, schema.expense.categoryId))
    .leftJoin(schema.supplier, eq(schema.supplier.id, schema.expense.supplierId))
    .leftJoin(schema.paymentMethod, eq(schema.paymentMethod.code, schema.expense.paymentMethod))
    .where(eq(schema.expense.id, id));
  if (!row) notFound();
  const { e } = row;
  const payments = await db
    .select({ p: schema.expensePayment, method: schema.paymentMethod.label })
    .from(schema.expensePayment)
    .innerJoin(schema.paymentMethod, eq(schema.paymentMethod.code, schema.expensePayment.method))
    .where(eq(schema.expensePayment.expenseId, id))
    .orderBy(asc(schema.expensePayment.paidOn), asc(schema.expensePayment.id));
  const methods = await db.select().from(schema.paymentMethod).where(eq(schema.paymentMethod.active, true)).orderBy(asc(schema.paymentMethod.label));
  const history = await db
    .select()
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.entity, "expense"), eq(schema.auditLog.entityId, String(id))))
    .orderBy(desc(schema.auditLog.at));
  const limit = await thresholdValue("cash_expense", 5000);
  const rest = Math.round((Number(e.amountTtc) - Number(e.paidAmount)) * 100) / 100;
  const editable = EXPENSE_EDITABLE.includes(e.status as ExpenseStatus);
  const canEdit = can(me, "expenses", "edit");
  const info: [string, React.ReactNode][] = [
    ["Catégorie", row.category],
    ["Fournisseur ou bénéficiaire", row.supplier ? <Link href={`/achats/fournisseurs/${e.supplierId}`} className="hover:text-accent">{row.supplier}</Link> : e.payee || "—"],
    ["Date de dépense", formatDate(e.expenseDate)],
    ["Échéance", e.dueDate ? formatDate(e.dueDate) : "—"],
    ["Moyen prévu", row.method ?? "—"],
    ["Responsable", e.responsibleName],
  ];
  if (e.period) info.push(["Charge récurrente", `mois ${e.period}`]);

  return (
    <>
      <PageHeader
        eyebrow="Charge"
        title={`${e.number} · ${e.label}`}
        description={<ExpenseBadge status={e.status} />}
        actions={
          <>
            {e.fileKey && (
              <a href={`/api/justificatifs/${id}`} target="_blank" rel="noopener" className="btn btn-ghost">
                Justificatif
              </a>
            )}
            {editable && canEdit && (
              <Link href={`/finance/charges/${id}/modifier`} className="btn btn-ghost">
                Modifier
              </Link>
            )}
            <Link href="/finance/charges" className="btn btn-ghost">
              Retour
            </Link>
          </>
        }
      />
      {e.cashAlert && (
        <p className="card mb-6 border-err/50 p-4 text-sm">
          Plus de {mad(limit)} réglés en espèces sur cette charge : au-delà de ce plafond (Paramètres, à confirmer par le comptable), la dépense risque de ne plus être déductible.
        </p>
      )}
      {e.status === "cancelled" && (
        <p className="card mb-6 p-4 text-sm">
          Annulée le {formatDateTime(e.cancelledAt)} : {e.cancelReason}
        </p>
      )}

      <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
        <div className="flex flex-col gap-6">
          <dl className="card grid gap-4 p-6 text-sm sm:grid-cols-2 xl:grid-cols-3">
            {info.map(([k, v]) => (
              <div key={k}>
                <dt className="text-text-3">{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
            {e.comment && (
              <div className="sm:col-span-2 xl:col-span-3">
                <dt className="text-text-3">Commentaire</dt>
                <dd className="whitespace-pre-line">{e.comment}</dd>
              </div>
            )}
          </dl>

          <section>
            <p className="eyebrow mb-3">Règlements</p>
            <div className="card overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Moyen</th>
                    <th>Référence</th>
                    <th className="text-right">Montant</th>
                    <th>Saisi par</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {payments.length === 0 && (
                    <tr>
                      <td colSpan={6} className="text-text-3">
                        Aucun règlement.
                      </td>
                    </tr>
                  )}
                  {payments.map(({ p, method }) => (
                    <tr key={p.id}>
                      <td>{formatDate(p.paidOn)}</td>
                      <td>{method}</td>
                      <td className="text-text-2">{p.reference || "—"}</td>
                      <td className="whitespace-nowrap text-right">{mad(p.amount)}</td>
                      <td className="text-text-2">{p.createdByName}</td>
                      <td className="text-right">
                        {canEdit && e.status !== "cancelled" && (
                          <ActionForm action={removeExpensePayment.bind(null, id, p.id)} submitLabel="Supprimer" confirm="Supprimer ce règlement ?" className="inline">
                            {null}
                          </ActionForm>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {canEdit && editable && (
              <ActionForm action={addExpensePayment.bind(null, id)} submitLabel="Enregistrer le règlement" resetOnSuccess className="card mt-2 grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-4">
                <Field name="paidOn" label="Date" type="date" defaultValue={todayMorocco()} max={todayMorocco()} required />
                <Field name="amount" label={`Montant (reste ${mad(rest)})`} inputMode="decimal" defaultValue={String(rest)} required />
                <SelectField name="method" label="Moyen" defaultValue={e.paymentMethod ?? ""} empty="Choisir…" options={methods.map((m) => ({ value: m.code, label: m.label }))} required />
                <Field name="reference" label="Référence (n° de chèque, virement…)" maxLength={80} />
              </ActionForm>
            )}
          </section>
        </div>

        <aside className="flex flex-col gap-6">
          <dl className="card flex flex-col gap-1 p-5 text-sm">
            <div className="flex justify-between">
              <dt className="text-text-2">Montant HT</dt>
              <dd>{mad(e.amountHt)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-text-2">TVA</dt>
              <dd>{mad(e.taxAmount)}</dd>
            </div>
            <div className="flex justify-between font-medium">
              <dt>TTC</dt>
              <dd>{mad(e.amountTtc)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-text-2">Payé</dt>
              <dd>{mad(e.paidAmount)}</dd>
            </div>
            {e.status !== "cancelled" && (
              <div className="flex justify-between font-medium">
                <dt>Reste à payer</dt>
                <dd>{mad(rest)}</dd>
              </div>
            )}
          </dl>
          {canEdit && e.status !== "cancelled" && Number(e.paidAmount) === 0 && (
            <details className="card p-5">
              <summary className="cursor-pointer font-medium">Annuler la charge</summary>
              <ActionForm action={cancelExpense.bind(null, id)} submitLabel="Annuler la charge" confirm="Annuler cette charge ?" className="mt-3 flex flex-col gap-3">
                <Field name="why" label="Raison" required />
              </ActionForm>
            </details>
          )}
          <section className="card p-5">
            <h2 className="mb-3 font-medium">Historique</h2>
            <ul className="flex flex-col gap-3 text-sm">
              {history.map((h) => (
                <li key={h.id}>
                  <span className="block text-xs text-text-3">
                    {formatDateTime(h.at)} · {h.userName}
                  </span>
                  {h.summary}
                </li>
              ))}
              {history.length === 0 && <li className="text-text-3">Générée automatiquement par {e.createdByName}.</li>}
            </ul>
          </section>
        </aside>
      </div>
    </>
  );
}
