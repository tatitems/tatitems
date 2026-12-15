import type { Metadata } from "next";
import Link from "next/link";
import { and, asc, count, eq, ilike, inArray, or, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { formatMad, priceTtc } from "@/lib/pricing";

export const metadata: Metadata = { title: "Produits" };

const PAGE_SIZE = 50;

export default async function ProductsPage({ searchParams }: PageProps<"/catalogue/produits">) {
  const me = await requirePermission("products", "view");
  const showCosts = me.permissions.has("special:costs");
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const cat = typeof sp.categorie === "string" && /^\d+$/.test(sp.categorie) ? Number(sp.categorie) : null;
  const etat = sp.etat === "inactifs" ? "inactifs" : sp.etat === "tous" ? "tous" : "actifs";
  const page = Math.max(1, Number(sp.page) || 1);

  const cats = await db.select().from(schema.category).orderBy(asc(schema.category.name));
  const catName = new Map(cats.map((c) => [c.id, c.name]));

  const where: SQL[] = [];
  if (etat !== "tous") where.push(eq(schema.product.active, etat === "actifs"));
  if (cat) {
    // Une famille inclut ses sous-familles.
    const ids = [cat, ...cats.filter((c) => c.parentId === cat).map((c) => c.id)];
    where.push(inArray(schema.product.categoryId, ids));
  }
  if (q) {
    const like = `%${q}%`;
    where.push(
      or(
        ilike(schema.product.reference, like),
        ilike(schema.product.designation, like),
        ilike(schema.product.manufacturerRef, like),
        ilike(schema.product.barcode, like),
        ilike(schema.brand.name, like),
      )!,
    );
  }
  const cond = where.length ? and(...where) : undefined;

  const base = db
    .select({ total: count() })
    .from(schema.product)
    .leftJoin(schema.brand, eq(schema.brand.id, schema.product.brandId))
    .where(cond);
  const [{ total }] = await base;
  const rows = await db
    .select({
      id: schema.product.id,
      reference: schema.product.reference,
      designation: schema.product.designation,
      categoryId: schema.product.categoryId,
      brand: schema.brand.name,
      salePrice: schema.product.salePrice,
      purchasePrice: schema.product.purchasePrice,
      rate: schema.taxRate.rate,
      tracking: schema.product.tracking,
      isKit: schema.product.isKit,
      active: schema.product.active,
    })
    .from(schema.product)
    .leftJoin(schema.brand, eq(schema.brand.id, schema.product.brandId))
    .innerJoin(schema.taxRate, eq(schema.taxRate.id, schema.product.taxRateId))
    .where(cond)
    .orderBy(asc(schema.product.reference))
    .limit(PAGE_SIZE)
    .offset((page - 1) * PAGE_SIZE);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const link = (p: number) =>
    `/catalogue/produits?${new URLSearchParams({ ...(q && { q }), ...(cat && { categorie: String(cat) }), ...(etat !== "actifs" && { etat }), page: String(p) })}`;

  const parents = cats.filter((c) => !c.parentId && c.active);

  return (
    <>
      <PageHeader
        eyebrow="Catalogue"
        title="Produits"
        description="Base unique des produits vendus par TATI. Un produit ayant servi ne se supprime pas : il se désactive."
        actions={
          <div className="flex flex-wrap gap-2">
            {can(me, "products", "export") && (
              <a href="/api/export/produits" className="btn btn-ghost">
                Exporter (Excel)
              </a>
            )}
            {can(me, "products", "create") && (
              <>
                <Link href="/catalogue/produits/import" className="btn btn-ghost">
                  Importer
                </Link>
                <Link href="/catalogue/produits/nouveau" className="btn btn-primary">
                  Nouveau produit
                </Link>
              </>
            )}
          </div>
        }
      />
      <form className="card mb-6 grid items-end gap-3 p-4 sm:grid-cols-[1fr_240px_160px_auto]">
        <label className="field">
          <span>Rechercher (référence, nom, marque, code-barres)</span>
          <input className="input" name="q" defaultValue={q} autoFocus />
        </label>
        <label className="field">
          <span>Catégorie</span>
          <select className="input" name="categorie" defaultValue={cat ?? ""}>
            <option value="">Toutes</option>
            {parents.map((p) => (
              <optgroup key={p.id} label={p.name}>
                <option value={p.id}>{p.name} (toute la famille)</option>
                {cats
                  .filter((c) => c.parentId === p.id && c.active)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </label>
        <label className="field">
          <span>État</span>
          <select className="input" name="etat" defaultValue={etat}>
            <option value="actifs">Actifs</option>
            <option value="inactifs">Inactifs</option>
            <option value="tous">Tous</option>
          </select>
        </label>
        <button className="btn btn-ghost">Filtrer</button>
      </form>

      <div className="card overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>Référence</th>
              <th>Désignation</th>
              <th>Catégorie</th>
              <th>Marque</th>
              <th className="text-right">Prix HT</th>
              <th className="text-right">Prix TTC</th>
              {showCosts && <th className="text-right">Prix d&apos;achat</th>}
              <th>Suivi</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={showCosts ? 8 : 7} className="text-text-3">
                  {q || cat ? "Aucun produit ne correspond." : "Aucun produit pour l'instant."}
                </td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.id} className={r.active ? "" : "opacity-60"}>
                <td className="whitespace-nowrap font-mono text-sm">
                  <Link href={`/catalogue/produits/${r.id}`} className="hover:text-accent">
                    {r.reference}
                  </Link>
                </td>
                <td>
                  <Link href={`/catalogue/produits/${r.id}`} className="hover:text-accent">
                    {r.designation}
                  </Link>
                  {!r.active && <span className="badge ml-2">Inactif</span>}
                </td>
                <td className="text-text-2">{r.categoryId ? catName.get(r.categoryId) : "—"}</td>
                <td className="text-text-2">{r.brand ?? "—"}</td>
                <td className="whitespace-nowrap text-right">{formatMad(r.salePrice)}</td>
                <td className="whitespace-nowrap text-right text-text-2">{formatMad(priceTtc(r.salePrice, r.rate))}</td>
                {showCosts && <td className="whitespace-nowrap text-right text-text-2">{formatMad(r.purchasePrice)}</td>}
                <td className="text-text-2">{r.isKit ? "Kit" : r.tracking === "lot" ? "Lot" : r.tracking === "serial" ? "Série" : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-4 flex items-center justify-between text-sm text-text-2">
        <span>
          {total} produit(s) · page {page} / {pages}
        </span>
        <span className="flex gap-2">
          {page > 1 && (
            <Link className="btn btn-ghost btn-sm" href={link(page - 1)}>
              Précédente
            </Link>
          )}
          {page < pages && (
            <Link className="btn btn-ghost btn-sm" href={link(page + 1)}>
              Suivante
            </Link>
          )}
        </span>
      </div>
    </>
  );
}
