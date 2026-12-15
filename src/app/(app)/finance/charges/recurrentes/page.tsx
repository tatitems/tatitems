import type { Metadata } from "next";
import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm, Field, SelectField, TextAreaField } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { todayMorocco } from "@/lib/lots";
import { formatMoney } from "@/lib/purchase";
import { addCategory, createRecurring, toggleCategory, toggleRecurring } from "../actions";
import { expenseFormData } from "../form-data";

export const metadata: Metadata = { title: "Charges récurrentes et catégories" };

export default async function RecurringPage() {
  const me = await requirePermission("expenses", "view");
  const edit = can(me, "expenses", "edit");
  const create = can(me, "expenses", "create");
  const recs = await db
    .select({ r: schema.recurringExpense, category: schema.expenseCategory.name, supplier: schema.supplier.tradeName })
    .from(schema.recurringExpense)
    .innerJoin(schema.expenseCategory, eq(schema.expenseCategory.id, schema.recurringExpense.categoryId))
    .leftJoin(schema.supplier, eq(schema.supplier.id, schema.recurringExpense.supplierId))
    .orderBy(asc(schema.recurringExpense.label));
  const categories = await db.select().from(schema.expenseCategory).orderBy(asc(schema.expenseCategory.name));
  const data = await expenseFormData();

  return (
    <>
      <PageHeader
        eyebrow="Charges"
        title="Charges récurrentes et catégories"
        description="Une charge récurrente (loyer, abonnement) crée une charge à payer chaque mois, à l'ouverture de la liste des charges."
        actions={
          <Link href="/finance/charges" className="btn btn-ghost">
            Retour aux charges
          </Link>
        }
      />
      <section className="mb-8">
        <p className="eyebrow mb-3">Charges récurrentes</p>
        <div className="card overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>Intitulé</th>
                <th>Catégorie</th>
                <th>Bénéficiaire</th>
                <th>Jour</th>
                <th>Période</th>
                <th className="text-right">TTC / mois</th>
                <th>État</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {recs.length === 0 && (
                <tr>
                  <td colSpan={8} className="text-text-3">
                    Aucune charge récurrente.
                  </td>
                </tr>
              )}
              {recs.map(({ r, category, supplier }) => (
                <tr key={r.id}>
                  <td>{r.label}</td>
                  <td className="text-text-2">{category}</td>
                  <td className="text-text-2">{supplier ?? (r.payee || "—")}</td>
                  <td>{r.dayOfMonth}</td>
                  <td className="text-text-2">
                    {r.startMonth} → {r.endMonth ?? "sans fin"}
                  </td>
                  <td className="whitespace-nowrap text-right">{formatMoney(Number(r.amountHt) + Number(r.taxAmount), "MAD")}</td>
                  <td>
                    <span className={`badge ${r.active ? "badge-ok" : ""}`}>{r.active ? "Active" : "Arrêtée"}</span>
                  </td>
                  <td className="text-right">
                    {edit && (
                      <ActionForm action={toggleRecurring.bind(null, r.id)} submitLabel={r.active ? "Arrêter" : "Réactiver"} className="inline">
                        {null}
                      </ActionForm>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {create && (
          <ActionForm action={createRecurring} submitLabel="Créer la charge récurrente" resetOnSuccess className="card mt-2 grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-4">
            <div className="sm:col-span-2">
              <Field name="label" label="Intitulé" required maxLength={160} placeholder="ex. Loyer du dépôt" />
            </div>
            <SelectField name="categoryId" label="Catégorie" empty="Choisir…" options={data.categories.map((c) => ({ value: c.id, label: c.name }))} required />
            <SelectField name="supplierId" label="Fournisseur" empty="—" options={data.suppliers.map((s) => ({ value: s.id, label: s.name }))} />
            <Field name="payee" label="Bénéficiaire (sinon)" maxLength={160} />
            <Field name="amountHt" label="Montant HT (MAD)" inputMode="decimal" required />
            <Field name="taxAmount" label="TVA (MAD)" inputMode="decimal" defaultValue="0" />
            <SelectField name="paymentMethod" label="Moyen prévu" empty="—" options={data.methods.map((m) => ({ value: m.code, label: m.label }))} />
            <Field name="dayOfMonth" label="Jour du mois (1 à 28)" type="number" min={1} max={28} defaultValue="1" required />
            <Field name="startMonth" label="Premier mois" type="month" defaultValue={todayMorocco().slice(0, 7)} required />
            <Field name="endMonth" label="Dernier mois (facultatif)" type="month" />
            <div className="sm:col-span-2 xl:col-span-4">
              <TextAreaField name="comment" label="Commentaire" rows={2} maxLength={2000} />
            </div>
          </ActionForm>
        )}
      </section>

      <section>
        <p className="eyebrow mb-3">Catégories de charges</p>
        <div className="card overflow-x-auto">
          <table className="table">
            <tbody>
              {categories.map((c) => (
                <tr key={c.id}>
                  <td>{c.name}</td>
                  <td>
                    <span className={`badge ${c.active ? "badge-ok" : ""}`}>{c.active ? "Active" : "Désactivée"}</span>
                  </td>
                  <td className="text-right">
                    {edit && (
                      <ActionForm action={toggleCategory.bind(null, c.id)} submitLabel={c.active ? "Désactiver" : "Réactiver"} className="inline">
                        {null}
                      </ActionForm>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {edit && (
          <ActionForm action={addCategory} submitLabel="Ajouter" resetOnSuccess className="card mt-2 flex flex-wrap items-end gap-3 p-4">
            <div className="min-w-[260px] flex-1">
              <Field name="name" label="Nouvelle catégorie" required maxLength={80} />
            </div>
          </ActionForm>
        )}
      </section>
    </>
  );
}
