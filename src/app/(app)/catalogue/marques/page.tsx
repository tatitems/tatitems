import type { Metadata } from "next";
import { asc, count, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm, Field } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { saveBrand, toggleBrand } from "../ref-actions";

export const metadata: Metadata = { title: "Marques" };

export default async function BrandsPage() {
  const me = await requirePermission("products", "view");
  const edit = can(me, "products", "edit");
  const brands = await db.select().from(schema.brand).orderBy(asc(schema.brand.name));
  const counts = await db
    .select({ id: schema.product.brandId, n: count() })
    .from(schema.product)
    .where(eq(schema.product.active, true))
    .groupBy(schema.product.brandId);

  return (
    <>
      <PageHeader eyebrow="Catalogue" title="Marques" description="Fabricants et marques des produits. Une marque se désactive mais ne se supprime pas." />
      <div className="card overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>Marque</th>
              <th>Produits actifs</th>
              <th>État</th>
              {edit && <th />}
            </tr>
          </thead>
          <tbody>
            {brands.length === 0 && (
              <tr>
                <td colSpan={4} className="text-text-3">
                  Aucune marque.
                </td>
              </tr>
            )}
            {brands.map((b) => (
              <tr key={b.id}>
                <td>
                  {edit ? (
                    <ActionForm action={saveBrand.bind(null, b.id)} submitLabel="OK" className="flex items-end gap-2">
                      <Field name="name" label="Nom" defaultValue={b.name} required className="input w-64" />
                    </ActionForm>
                  ) : (
                    b.name
                  )}
                </td>
                <td className="text-text-2">{counts.find((c) => c.id === b.id)?.n ?? 0}</td>
                <td>{b.active ? <span className="badge badge-ok">Active</span> : <span className="badge">Inactive</span>}</td>
                {edit && (
                  <td className="text-right">
                    <ActionForm action={toggleBrand.bind(null, b.id, !b.active)} submitLabel={b.active ? "Désactiver" : "Réactiver"} className="inline">
                      {null}
                    </ActionForm>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {can(me, "products", "create") && (
        <div className="card mt-8 max-w-[480px] p-6">
          <h2 className="mb-4 text-lg font-medium">Nouvelle marque</h2>
          <ActionForm action={saveBrand.bind(null, null)} submitLabel="Ajouter" resetOnSuccess className="grid items-end gap-3 sm:grid-cols-[1fr_auto]">
            <Field name="name" label="Nom" required />
          </ActionForm>
        </div>
      )}
    </>
  );
}
