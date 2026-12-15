import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm, Field, FieldError, SelectField } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { formatDateTime } from "@/lib/format";
import { loadKits } from "@/lib/kits";
import { formatMad, priceTtc } from "@/lib/pricing";
import { fmtQty } from "@/lib/stock-types";
import { deleteProductFile, saveProduct, setProductActive, uploadProductFiles } from "../actions";
import { removeKitComponent, setKitComponent } from "../kit-actions";
import { loadProductOptions, ProductForm } from "../product-form";

export const metadata: Metadata = { title: "Produit" };

const kb = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} Mo` : `${Math.max(1, Math.round(n / 1024))} Ko`);

export default async function ProductPage({ params }: PageProps<"/catalogue/produits/[id]">) {
  const { id } = await params;
  const me = await requirePermission("products", "view");
  const showCosts = me.permissions.has("special:costs");
  const edit = can(me, "products", "edit");

  const [p] = await db.select().from(schema.product).where(eq(schema.product.id, id));
  if (!p) notFound();
  const [tax] = await db.select().from(schema.taxRate).where(eq(schema.taxRate.id, p.taxRateId));
  const options = await loadProductOptions();
  const files = await db.select().from(schema.productFile).where(eq(schema.productFile.productId, id)).orderBy(asc(schema.productFile.createdAt));
  const prices = await db
    .select()
    .from(schema.productPriceHistory)
    .where(showCosts ? eq(schema.productPriceHistory.productId, id) : and(eq(schema.productPriceHistory.productId, id), eq(schema.productPriceHistory.kind, "sale")))
    .orderBy(desc(schema.productPriceHistory.at))
    .limit(20);
  const history = await db
    .select()
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.entity, "product"), eq(schema.auditLog.entityId, id)))
    .orderBy(desc(schema.auditLog.at))
    .limit(15);
  const photos = files.filter((f) => f.kind === "photo");
  const [kit] = p.isKit ? await loadKits([id]) : [];
  const components = p.isKit
    ? (
        await db
          .select({ id: schema.product.id, ref: schema.product.reference, name: schema.product.designation })
          .from(schema.product)
          .where(and(eq(schema.product.isKit, false), eq(schema.product.active, true)))
          .orderBy(asc(schema.product.reference))
      ).map((c) => ({ value: c.id, label: `${c.ref} – ${c.name}` }))
    : [];
  const docs = files.filter((f) => f.kind === "document");

  return (
    <>
      <PageHeader
        eyebrow={`Produit · ${p.reference}`}
        title={p.designation}
        description={
          <>
            {formatMad(p.salePrice)} HT · {formatMad(priceTtc(p.salePrice, tax.rate))} TTC ({tax.label}) · {p.active ? "Actif" : "Inactif"}
          </>
        }
        actions={
          <Link href="/catalogue/produits" className="btn btn-ghost">
            Retour
          </Link>
        }
      />

      <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
        <ProductForm action={saveProduct.bind(null, id)} options={options} p={p} showCosts={showCosts} disabled={!edit} />

        <aside className="flex flex-col gap-6">
          <section className="card p-5">
            <h2 className="mb-3 font-medium">Photos</h2>
            {photos.length === 0 && <p className="text-sm text-text-3">Aucune photo.</p>}
            <div className="grid grid-cols-2 gap-3">
              {photos.map((f) => (
                <figure key={f.id} className="overflow-hidden rounded-lg border border-line">
                  <a href={`/api/fichiers/${f.id}`} target="_blank" rel="noreferrer">
                    {/* eslint-disable-next-line @next/next/no-img-element -- fichier privé servi après contrôle des droits */}
                    <img src={`/api/fichiers/${f.id}`} alt={f.name} className="aspect-square w-full object-cover" />
                  </a>
                  {edit && (
                    <ActionForm action={deleteProductFile.bind(null, f.id)} submitLabel="Retirer" confirm={`Retirer « ${f.name} » ?`} className="p-2">
                      {null}
                    </ActionForm>
                  )}
                </figure>
              ))}
            </div>
          </section>

          <section className="card p-5">
            <h2 className="mb-3 font-medium">Fiche technique, notice, certificats</h2>
            {docs.length === 0 && <p className="text-sm text-text-3">Aucun document.</p>}
            <ul className="flex flex-col gap-2 text-sm">
              {docs.map((f) => (
                <li key={f.id} className="flex items-center gap-2">
                  <a href={`/api/fichiers/${f.id}`} target="_blank" rel="noreferrer" className="flex-1 truncate hover:text-accent">
                    {f.name}
                  </a>
                  <span className="text-xs text-text-3">{kb(f.size)}</span>
                  {edit && (
                    <ActionForm action={deleteProductFile.bind(null, f.id)} submitLabel="×" confirm={`Retirer « ${f.name} » ?`} className="inline">
                      {null}
                    </ActionForm>
                  )}
                </li>
              ))}
            </ul>
          </section>

          {edit && (
            <section className="card p-5">
              <h2 className="mb-1 font-medium">Ajouter des fichiers</h2>
              <p className="mb-3 text-xs text-text-3">JPEG, PNG, WebP ou PDF, 10 Mo au plus par fichier.</p>
              <ActionForm action={uploadProductFiles.bind(null, id)} submitLabel="Envoyer" resetOnSuccess>
                <input type="file" name="files" multiple accept="image/jpeg,image/png,image/webp,application/pdf" className="text-sm" />
                <FieldError name="files" />
              </ActionForm>
            </section>
          )}

          {edit && (
            <section className="card p-5">
              <h2 className="mb-1 font-medium">{p.active ? "Désactiver le produit" : "Réactiver le produit"}</h2>
              <p className="mb-3 text-xs text-text-3">
                {p.active ? "Il ne sera plus proposé dans les nouveaux documents ; son historique reste consultable." : "Il sera de nouveau proposé."}
              </p>
              <ActionForm
                action={setProductActive.bind(null, id, !p.active)}
                submitLabel={p.active ? "Désactiver" : "Réactiver"}
                confirm={p.active ? "Désactiver ce produit ?" : undefined}
              >
                {null}
              </ActionForm>
            </section>
          )}

          <section className="card p-5">
            <h2 className="mb-3 font-medium">Historique des prix</h2>
            {prices.length === 0 && <p className="text-sm text-text-3">Aucun changement.</p>}
            <ul className="flex flex-col gap-2 text-sm">
              {prices.map((h) => (
                <li key={h.id}>
                  <span className="text-text-2">{formatDateTime(h.at)}</span> · {h.kind === "sale" ? "Vente HT" : "Achat"} :{" "}
                  {h.oldPrice != null && <span className="text-text-3 line-through">{formatMad(h.oldPrice)}</span>} {formatMad(h.newPrice)}
                  <span className="block text-xs text-text-3">{h.userName}</span>
                </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>


      {p.isKit && (
        <section className="mt-8">
          <p className="eyebrow mb-3">Composition du kit</p>
          <div className="card p-5">
            {kit && kit.items.length > 0 ? (
              <table className="table">
                <thead>
                  <tr>
                    <th>Composant</th>
                    <th className="text-right">Par kit</th>
                    <th className="text-right">Disponible</th>
                    {showCosts && <th className="text-right">Coût moyen</th>}
                    {edit && <th />}
                  </tr>
                </thead>
                <tbody>
                  {kit.items.map((c) => (
                    <tr key={c.componentId}>
                      <td>
                        <Link href={`/catalogue/produits/${c.componentId}`} className="hover:text-accent">
                          {c.ref}
                        </Link>
                        <span className="block text-xs text-text-3">{c.designation}</span>
                      </td>
                      <td className="text-right">
                        {fmtQty(c.perKit)} {c.unit}
                      </td>
                      <td className="text-right text-text-2">{fmtQty(c.available)}</td>
                      {showCosts && <td className="text-right text-text-2">{formatMad(c.avgCost)}</td>}
                      {edit && (
                        <td className="text-right">
                          <ActionForm action={removeKitComponent.bind(null, id, c.componentId)} submitLabel="Retirer" className="inline">
                            {null}
                          </ActionForm>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="text-sm text-text-3">Aucun composant : ajoutez les produits qui forment ce kit.</p>
            )}
            {kit && kit.items.length > 0 && (
              <p className="mt-4 text-sm">
                Kits complets disponibles : <strong>{fmtQty(kit.available)}</strong>
                {showCosts && kit.cost != null && <> · Coût du kit (coûts moyens) : {formatMad(kit.cost.toFixed(2))}</>}
              </p>
            )}
            {edit && (
              <ActionForm action={setKitComponent.bind(null, id)} submitLabel="Ajouter ou mettre à jour" resetOnSuccess className="mt-4 grid items-end gap-3 border-t border-line pt-4 sm:grid-cols-[1fr_140px_auto]">
                <SelectField name="componentId" label="Composant" options={components} empty="— Choisir —" required />
                <Field name="quantity" label="Quantité par kit" inputMode="decimal" defaultValue="1" required />
              </ActionForm>
            )}
          </div>
        </section>
      )}

      <section className="mt-8">
        <p className="eyebrow mb-3">Historique du produit</p>
        <div className="card overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Par</th>
                <th>Opération</th>
              </tr>
            </thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.id}>
                  <td className="whitespace-nowrap text-text-2">{formatDateTime(h.at)}</td>
                  <td className="text-text-2">{h.userName ?? "Système"}</td>
                  <td>{h.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-sm">
          <Link href={`/stock/produit/${id}`} className="text-accent hover:underline">
            Voir le stock et les mouvements de ce produit
          </Link>
        </p>
      </section>
    </>
  );
}
