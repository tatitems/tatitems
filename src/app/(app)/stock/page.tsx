import type { Metadata } from "next";
import Link from "next/link";
import { and, asc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { formatMad } from "@/lib/pricing";
import { loadKits } from "@/lib/kits";
import { todayMorocco } from "@/lib/lots";
import { expiryAlertDays } from "@/lib/settings";
import { fmtQty } from "@/lib/stock-types";

export const metadata: Metadata = { title: "État du stock" };

const PAGE_SIZE = 50;

export default async function StockPage({ searchParams }: PageProps<"/stock">) {
  const me = await requirePermission("stock", "view");
  const showCosts = me.permissions.has("special:costs");
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const cat = typeof sp.categorie === "string" && /^\d+$/.test(sp.categorie) ? Number(sp.categorie) : null;
  const depot = typeof sp.depot === "string" ? sp.depot : "";
  const vue = sp.vue === "alertes" ? "alertes" : sp.vue === "tous" ? "tous" : "stock";
  const page = Math.max(1, Number(sp.page) || 1);

  const cats = await db.select().from(schema.category).orderBy(asc(schema.category.name));
  const warehouses = await db.select().from(schema.warehouse).orderBy(asc(schema.warehouse.name));

  const b = schema.stockBalance;
  const w = schema.warehouse;
  const inDepot = depot ? sql`${b.warehouse} = ${depot}` : sql`true`;
  const physical = sql<string>`coalesce(sum(${b.qty}) filter (where not ${w.quarantine} and ${inDepot}), 0)`;
  const reserved = sql<string>`coalesce(sum(${b.reserved}) filter (where not ${w.quarantine} and ${inDepot}), 0)`;
  const quarantine = sql<string>`coalesce(sum(${b.qty}) filter (where ${w.quarantine} and ${inDepot}), 0)`;
  const transit = sql<string>`coalesce((select sum(m.quantity) from stock_movement m where m.product_id = ${schema.product.id} and m.status = 'in_transit'${
    depot ? sql` and m.to_warehouse = ${depot}` : sql``
  }), 0)`;
  const available = sql`(${physical} - ${reserved})`;

  const where: SQL[] = [eq(schema.product.active, true), eq(schema.product.isKit, false)];
  if (cat) where.push(inArray(schema.product.categoryId, [cat, ...cats.filter((c) => c.parentId === cat).map((c) => c.id)]));
  if (q) {
    const like = `%${q}%`;
    where.push(or(ilike(schema.product.reference, like), ilike(schema.product.designation, like), ilike(schema.product.barcode, like))!);
  }
  const having =
    vue === "alertes"
      ? sql`${available} < ${schema.product.minStock} and ${schema.product.minStock} > 0`
      : vue === "stock"
        ? sql`(${physical} <> 0 or ${quarantine} <> 0 or ${transit} <> 0)`
        : undefined;

  const query = db
    .select({
      id: schema.product.id,
      ref: schema.product.reference,
      designation: schema.product.designation,
      unit: schema.product.unitCode,
      minStock: schema.product.minStock,
      avgCost: schema.product.avgCost,
      physical,
      reserved,
      quarantine,
      transit,
    })
    .from(schema.product)
    .leftJoin(b, eq(b.productId, schema.product.id))
    .leftJoin(w, eq(w.code, b.warehouse))
    .where(and(...where))
    .groupBy(schema.product.id)
    .having(having)
    .$dynamic();

  const all = await query.orderBy(asc(schema.product.reference));
  const total = all.length;
  const rows = all.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const value = all.reduce((s, r) => s + (Number(r.physical) + Number(r.quarantine) + Number(r.transit)) * Number(r.avgCost ?? 0), 0);
  const [{ alerts }] = await db
    .select({ alerts: sql<number>`count(*)::int` })
    .from(
      db
        .select({ id: schema.product.id })
        .from(schema.product)
        .leftJoin(b, eq(b.productId, schema.product.id))
        .leftJoin(w, eq(w.code, b.warehouse))
        .where(eq(schema.product.active, true))
        .groupBy(schema.product.id)
        .having(sql`coalesce(sum(${b.qty} - ${b.reserved}) filter (where not ${w.quarantine}), 0) < ${schema.product.minStock} and ${schema.product.minStock} > 0`)
        .as("a"),
    );
  // Lots en stock qui expirent dans le délai d'alerte, ou déjà expirés.
  const today = todayMorocco();
  const alertDays = await expiryAlertDays();
  const limit = new Date(Date.parse(`${today}T00:00:00Z`) + alertDays * 86400000).toISOString().slice(0, 10);
  const [{ expiring }] = await db
    .select({ expiring: sql<number>`count(distinct ${schema.stockLot.id})::int` })
    .from(schema.stockLot)
    .innerJoin(b, eq(b.lotId, schema.stockLot.id))
    .where(and(sql`${b.qty} > 0`, sql`${schema.stockLot.expiryDate} <= ${limit}`));
  const kits = page === 1 && !depot ? (await loadKits()).filter((k) => k.active && (!q || `${k.reference} ${k.designation}`.toLowerCase().includes(q.toLowerCase()))) : [];
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const link = (p: number) =>
    `/stock?${new URLSearchParams({ ...(q && { q }), ...(cat && { categorie: String(cat) }), ...(depot && { depot }), ...(vue !== "stock" && { vue }), page: String(p) })}`;

  return (
    <>
      <PageHeader
        eyebrow="Stock"
        title="État du stock"
        description="Disponible = stock physique − stock réservé. Le stock en Quarantaine n'est jamais disponible à la vente."
        actions={
          <div className="flex flex-wrap gap-2">
            {can(me, "stock", "validate") && (
              <Link href="/stock/reprise" className="btn btn-ghost">
                Reprise du stock initial
              </Link>
            )}
            {can(me, "stock", "create") && (
              <Link href="/stock/mouvements/nouveau" className="btn btn-primary">
                Nouveau mouvement
              </Link>
            )}
          </div>
        }
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Link href="/stock?vue=alertes" className="card p-5 transition-colors hover:border-accent">
          <p className="text-sm text-text-2">Sous le stock minimum</p>
          <p className={`mt-1 text-2xl font-medium ${alerts > 0 ? "text-accent" : ""}`}>{alerts}</p>
        </Link>
        <Link href="/stock/lots" className="card p-5 transition-colors hover:border-accent">
          <p className="text-sm text-text-2">Lots expirés ou expirant sous {alertDays} jours</p>
          <p className={`mt-1 text-2xl font-medium ${expiring > 0 ? "text-accent" : ""}`}>{expiring}</p>
        </Link>
        <div className="card p-5">
          <p className="text-sm text-text-2">Produits affichés</p>
          <p className="mt-1 text-2xl font-medium">{total}</p>
        </div>
        {showCosts && (
          <div className="card p-5">
            <p className="text-sm text-text-2">Valeur au coût moyen pondéré</p>
            <p className="mt-1 text-2xl font-medium">{formatMad(value.toFixed(2))}</p>
          </div>
        )}
      </div>

      <form className="card mb-6 grid items-end gap-3 p-4 sm:grid-cols-2 xl:grid-cols-[1fr_220px_180px_180px_auto]">
        <label className="field">
          <span>Rechercher (référence, nom, code-barres)</span>
          <input className="input" name="q" defaultValue={q} />
        </label>
        <label className="field">
          <span>Catégorie</span>
          <select className="input" name="categorie" defaultValue={cat ?? ""}>
            <option value="">Toutes</option>
            {cats
              .filter((c) => !c.parentId)
              .map((p) => (
                <optgroup key={p.id} label={p.name}>
                  <option value={p.id}>{p.name} (toute la famille)</option>
                  {cats
                    .filter((c) => c.parentId === p.id)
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
          <span>Dépôt</span>
          <select className="input" name="depot" defaultValue={depot}>
            <option value="">Tous</option>
            {warehouses.map((x) => (
              <option key={x.code} value={x.code}>
                {x.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Afficher</span>
          <select className="input" name="vue" defaultValue={vue}>
            <option value="stock">Produits en stock</option>
            <option value="alertes">Sous le minimum</option>
            <option value="tous">Tous les produits actifs</option>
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
              <th className="text-right">Physique</th>
              <th className="text-right">Réservé</th>
              <th className="text-right">Disponible</th>
              <th className="text-right">Minimum</th>
              <th className="text-right">Quarantaine</th>
              <th className="text-right">En transit</th>
              {showCosts && <th className="text-right">Valeur</th>}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={showCosts ? 9 : 8} className="text-text-3">
                  {vue === "alertes" ? "Aucun produit sous son stock minimum." : "Aucun stock enregistré. Commencez par des entrées initiales."}
                </td>
              </tr>
            )}
            {rows.map((r) => {
              const avail = Number(r.physical) - Number(r.reserved);
              const low = Number(r.minStock) > 0 && avail < Number(r.minStock);
              return (
                <tr key={r.id}>
                  <td className="whitespace-nowrap font-mono text-sm">
                    <Link href={`/stock/produit/${r.id}`} className="hover:text-accent">
                      {r.ref}
                    </Link>
                  </td>
                  <td>{r.designation}</td>
                  <td className="text-right">{fmtQty(r.physical)}</td>
                  <td className="text-right text-text-2">{fmtQty(r.reserved)}</td>
                  <td className={`text-right font-medium ${avail < 0 ? "text-err" : low ? "text-accent" : ""}`}>
                    {fmtQty(avail)}
                    {low && <span className="badge badge-accent ml-2">Alerte</span>}
                  </td>
                  <td className="text-right text-text-2">{Number(r.minStock) > 0 ? fmtQty(r.minStock) : "—"}</td>
                  <td className="text-right text-text-2">{Number(r.quarantine) ? fmtQty(r.quarantine) : "—"}</td>
                  <td className="text-right text-text-2">{Number(r.transit) ? fmtQty(r.transit) : "—"}</td>
                  {showCosts && (
                    <td className="whitespace-nowrap text-right text-text-2">
                      {r.avgCost == null ? "—" : formatMad(((Number(r.physical) + Number(r.quarantine) + Number(r.transit)) * Number(r.avgCost)).toFixed(2))}
                    </td>
                  )}
                </tr>
              );
            })}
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
      {kits.length > 0 && (
        <section className="mt-8">
          <p className="eyebrow mb-3">Kits (disponible calculé à partir des composants)</p>
          <div className="card overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Référence</th>
                  <th>Désignation</th>
                  <th>Composants</th>
                  <th className="text-right">Kits disponibles</th>
                  {showCosts && <th className="text-right">Coût du kit</th>}
                </tr>
              </thead>
              <tbody>
                {kits.map((k) => (
                  <tr key={k.id}>
                    <td className="whitespace-nowrap font-mono text-sm">
                      <Link href={`/catalogue/produits/${k.id}`} className="hover:text-accent">
                        {k.reference}
                      </Link>
                    </td>
                    <td>{k.designation}</td>
                    <td className="text-sm text-text-2">
                      {k.items.length === 0
                        ? "Composition à définir"
                        : k.items.map((c) => (
                            <span key={c.componentId} className="block">
                              {fmtQty(c.perKit)} × {c.ref} <span className="text-text-3">({fmtQty(c.available)} dispo.)</span>
                            </span>
                          ))}
                    </td>
                    <td className="text-right font-medium">{fmtQty(k.available)}</td>
                    {showCosts && <td className="whitespace-nowrap text-right text-text-2">{k.cost == null ? "—" : formatMad(k.cost.toFixed(2))}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
