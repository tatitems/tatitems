import type { Metadata } from "next";
import { asc, count, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm, Field } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { saveCategory, toggleCategory } from "../ref-actions";

export const metadata: Metadata = { title: "Catégories" };

function ParentSelect({ parents, value, exclude }: { parents: { id: number; name: string }[]; value?: number | null; exclude?: number }) {
  return (
    <label className="field">
      <span>Famille</span>
      <select name="parentId" className="input" defaultValue={value ?? ""}>
        <option value="">— Famille principale —</option>
        {parents
          .filter((p) => p.id !== exclude)
          .map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
      </select>
    </label>
  );
}

export default async function CategoriesPage() {
  const me = await requirePermission("products", "view");
  const edit = can(me, "products", "edit");
  const cats = await db.select().from(schema.category).orderBy(asc(schema.category.name));
  const counts = await db
    .select({ id: schema.product.categoryId, n: count() })
    .from(schema.product)
    .where(eq(schema.product.active, true))
    .groupBy(schema.product.categoryId);
  const n = (id: number) => counts.find((c) => c.id === id)?.n ?? 0;
  const parents = cats.filter((c) => !c.parentId);
  const activeParents = parents.filter((p) => p.active);

  return (
    <>
      <PageHeader
        eyebrow="Catalogue"
        title="Catégories"
        description="Familles et sous-familles de produits, sur deux niveaux. Une catégorie se désactive mais ne se supprime pas : les produits qui l'utilisent la gardent."
      />
      <div className="flex flex-col gap-4">
        {parents.map((p) => (
          <section key={p.id} className="card p-5">
            <CategoryRow c={p} parents={activeParents} edit={edit} products={n(p.id)} top />
            <div className="mt-3 flex flex-col gap-2 border-l border-line pl-4">
              {cats
                .filter((c) => c.parentId === p.id)
                .map((c) => (
                  <CategoryRow key={c.id} c={c} parents={activeParents} edit={edit} products={n(c.id)} />
                ))}
            </div>
          </section>
        ))}
      </div>
      {can(me, "products", "create") && (
        <div className="card mt-8 max-w-[640px] p-6">
          <h2 className="mb-4 text-lg font-medium">Nouvelle catégorie</h2>
          <ActionForm action={saveCategory.bind(null, null)} submitLabel="Ajouter" resetOnSuccess className="grid items-end gap-3 sm:grid-cols-2">
            <Field name="name" label="Nom" required />
            <ParentSelect parents={activeParents} />
          </ActionForm>
        </div>
      )}
    </>
  );
}

function CategoryRow({
  c,
  parents,
  edit,
  products,
  top,
}: {
  c: typeof schema.category.$inferSelect;
  parents: { id: number; name: string }[];
  edit: boolean;
  products: number;
  top?: boolean;
}) {
  return (
    <details className="group">
      <summary className="flex cursor-pointer list-none items-center gap-3">
        <span className={top ? "font-medium" : "text-sm text-text-2"}>{c.name}</span>
        <span className="text-xs text-text-3">{products} produit(s)</span>
        {!c.active && <span className="badge">Inactive</span>}
        {edit && <span className="ml-auto text-xs text-text-3 group-open:hidden">Modifier</span>}
      </summary>
      {edit && (
        <div className="mt-3 grid gap-3 rounded-lg bg-surface-2 p-4 lg:grid-cols-[1fr_auto]">
          <ActionForm action={saveCategory.bind(null, c.id)} className="grid items-end gap-3 sm:grid-cols-2">
            <Field name="name" label="Nom" defaultValue={c.name} required />
            <ParentSelect parents={parents} value={c.parentId} exclude={c.id} />
          </ActionForm>
          <ActionForm action={toggleCategory.bind(null, c.id, !c.active)} submitLabel={c.active ? "Désactiver" : "Réactiver"} className="self-end">
            {null}
          </ActionForm>
        </div>
      )}
    </details>
  );
}
