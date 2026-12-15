import type { Metadata } from "next";
import Link from "next/link";
import { asc } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm, Field } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { addCustomerCategory, setCategoryDiscount } from "../actions";

export const metadata: Metadata = { title: "Catégories de clients" };

export default async function CategoriesPage() {
  const me = await requirePermission("crm", "view");
  const validate = can(me, "crm", "validate");
  const cats = await db.select().from(schema.customerCategory).orderBy(asc(schema.customerCategory.name));
  return (
    <>
      <PageHeader
        eyebrow="Clients"
        title="Catégories et remises"
        description="Prix de base du catalogue, moins la remise de la catégorie du client (décision Q10). Une remise propre à un client prend le dessus. Seule la direction modifie les remises."
        actions={
          <Link href="/crm/clients" className="btn btn-ghost">
            Retour aux clients
          </Link>
        }
      />
      <div className="card max-w-[760px] overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>Catégorie</th>
              <th>Remise (%)</th>
            </tr>
          </thead>
          <tbody>
            {cats.map((c) => (
              <tr key={c.id}>
                <td>{c.name}</td>
                <td>
                  {validate ? (
                    <ActionForm action={setCategoryDiscount.bind(null, c.id)} submitLabel="Enregistrer" className="flex items-end gap-2">
                      <div className="w-28">
                        <Field name="discountPct" label="" defaultValue={String(Number(c.discountPct))} inputMode="decimal" aria-label={`Remise ${c.name}`} />
                      </div>
                    </ActionForm>
                  ) : (
                    `${Number(c.discountPct)} %`
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {validate && (
        <ActionForm action={addCustomerCategory} submitLabel="Ajouter" resetOnSuccess className="card mt-4 flex max-w-[760px] flex-wrap items-end gap-3 p-4">
          <div className="min-w-[260px] flex-1">
            <Field name="name" label="Nouvelle catégorie" required maxLength={80} />
          </div>
        </ActionForm>
      )}
    </>
  );
}
