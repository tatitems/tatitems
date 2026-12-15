import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm, CheckField, Field, SelectField, TextAreaField } from "@/components/action-form";
import type { ActionState } from "@/lib/action-state";

type Product = typeof schema.product.$inferSelect;

export async function loadProductOptions() {
  const [cats, brands, units, taxes, warehouses] = await Promise.all([
    db.select().from(schema.category).orderBy(asc(schema.category.name)),
    db.select().from(schema.brand).where(eq(schema.brand.active, true)).orderBy(asc(schema.brand.name)),
    db.select().from(schema.unit).where(eq(schema.unit.active, true)).orderBy(asc(schema.unit.label)),
    db.select().from(schema.taxRate).where(eq(schema.taxRate.active, true)).orderBy(asc(schema.taxRate.rate)),
    db.select().from(schema.warehouse).where(eq(schema.warehouse.active, true)).orderBy(asc(schema.warehouse.name)),
  ]);
  // « Famille › Sous-famille », familles inactives exclues.
  const parents = new Map(cats.filter((c) => !c.parentId).map((c) => [c.id, c]));
  const categories = cats
    .filter((c) => c.active && (!c.parentId || parents.get(c.parentId)?.active))
    .map((c) => ({ value: c.id, label: c.parentId ? `${parents.get(c.parentId)?.name} › ${c.name}` : c.name }))
    .sort((a, b) => a.label.localeCompare(b.label, "fr"));
  return {
    categories,
    brands: brands.map((b) => ({ value: b.id, label: b.name })),
    units: units.map((u) => ({ value: u.code, label: u.label })),
    taxes: taxes.map((t) => ({ value: t.id, label: `${t.label} (${Number(t.rate)} %)` })),
    defaultTax: taxes.find((t) => t.isDefault)?.id ?? taxes[0]?.id,
    warehouses: warehouses.filter((w) => !w.quarantine).map((w) => ({ value: w.code, label: w.name })),
  };
}

const num = (v: string | null | undefined) => (v == null ? "" : String(Number(v)));

export function ProductForm({
  action,
  options,
  p,
  showCosts,
  disabled,
  submitLabel,
}: {
  action: (s: ActionState, f: FormData) => Promise<ActionState>;
  options: Awaited<ReturnType<typeof loadProductOptions>>;
  p?: Product;
  showCosts: boolean;
  disabled?: boolean;
  submitLabel?: string;
}) {
  return (
    <ActionForm action={action} submitLabel={submitLabel} noSubmit={disabled}>
      <fieldset disabled={disabled} className="flex flex-col gap-6">
        <section className="card grid gap-4 p-6 sm:grid-cols-2">
          <h2 className="text-lg font-medium sm:col-span-2">Identification</h2>
          <Field name="reference" label="Référence" defaultValue={p?.reference} required hint="Code unique interne" />
          <Field name="designation" label="Désignation" defaultValue={p?.designation} required />
          <SelectField name="categoryId" label="Catégorie" options={options.categories} empty="— Aucune —" defaultValue={p?.categoryId ?? ""} />
          <SelectField name="brandId" label="Marque" options={options.brands} empty="— Aucune —" defaultValue={p?.brandId ?? ""} />
          <Field name="manufacturerRef" label="Référence fabricant" defaultValue={p?.manufacturerRef} />
          <Field name="barcode" label="Code-barres (EAN…)" defaultValue={p?.barcode} inputMode="numeric" />
          <div className="sm:col-span-2">
            <TextAreaField name="description" label="Description" defaultValue={p?.description} />
          </div>
        </section>

        <section className="card grid gap-4 p-6 sm:grid-cols-3">
          <h2 className="text-lg font-medium sm:col-span-3">Prix et TVA</h2>
          <Field name="salePrice" label="Prix de vente HT (MAD)" defaultValue={num(p?.salePrice) || ""} inputMode="decimal" required />
          <SelectField name="taxRateId" label="TVA" options={options.taxes} defaultValue={p?.taxRateId ?? options.defaultTax} required />
          <SelectField name="unitCode" label="Unité" options={options.units} defaultValue={p?.unitCode ?? "PCE"} required />
          {showCosts && (
            <Field
              name="purchasePrice"
              label="Prix d'achat (MAD)"
              defaultValue={num(p?.purchasePrice)}
              inputMode="decimal"
              hint="Dernier coût, frais d'approche inclus. Mis à jour par les réceptions (phase 3)."
            />
          )}
        </section>

        <section className="card grid gap-4 p-6 sm:grid-cols-2">
          <h2 className="text-lg font-medium sm:col-span-2">Stock et traçabilité</h2>
          <Field name="minStock" label="Stock minimum (alerte)" defaultValue={num(p?.minStock) || "0"} inputMode="decimal" />
          <Field name="maxStock" label="Stock maximum souhaité" defaultValue={num(p?.maxStock)} inputMode="decimal" />
          <SelectField name="defaultWarehouse" label="Dépôt par défaut" options={options.warehouses} empty="— Aucun —" defaultValue={p?.defaultWarehouse ?? ""} />
          <Field name="defaultLocation" label="Emplacement par défaut" defaultValue={p?.defaultLocation} placeholder="ex. Allée B, étagère 3" />
          <SelectField
            name="tracking"
            label="Suivi"
            options={[
              { value: "none", label: "Aucun" },
              { value: "lot", label: "Par lot" },
              { value: "serial", label: "Par numéro de série" },
            ]}
            defaultValue={p?.tracking ?? "none"}
          />
          <div className="flex flex-col justify-end gap-3 pb-1">
            <CheckField name="expiryManaged" label="Gestion de la péremption" hint="Date d'expiration obligatoire à la réception" defaultChecked={p?.expiryManaged} />
            <CheckField name="customMade" label="Fabriqué sur mesure" hint="Implants CPMH (commande, puis fabrication)" defaultChecked={p?.customMade} />
            <CheckField name="isKit" label="Kit (pack de produits)" hint="Composants à définir sur la fiche ; pas de stock propre" defaultChecked={p?.isKit} />
          </div>
        </section>

        <section className="card grid gap-4 p-6 sm:grid-cols-2">
          <h2 className="text-lg font-medium sm:col-span-2">Réglementaire</h2>
          <Field name="regNumber" label="N° d'enregistrement du dispositif médical" defaultValue={p?.regNumber} hint="Si applicable [À vérifier : autorité marocaine]" />
          <Field name="regDate" label="Date d'enregistrement" type="date" defaultValue={p?.regDate ?? ""} />
        </section>
      </fieldset>
    </ActionForm>
  );
}
