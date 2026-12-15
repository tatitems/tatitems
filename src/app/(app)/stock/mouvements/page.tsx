import type { Metadata } from "next";
import Link from "next/link";
import { aliasedTable, and, count, desc, eq, gte, ilike, lt, or, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { formatDateTime } from "@/lib/format";
import { fmtQty, isMovementType, MOVEMENT_TYPES, STATUS_LABELS, typeLabel } from "@/lib/stock-types";
import { StatusBadge } from "../status-badge";

export const metadata: Metadata = { title: "Mouvements de stock" };

const PAGE_SIZE = 50;
const fromWh = aliasedTable(schema.warehouse, "from_wh");
const toWh = aliasedTable(schema.warehouse, "to_wh");

export default async function MovementsPage({ searchParams }: PageProps<"/stock/mouvements">) {
  const me = await requirePermission("stock", "view");
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const type = typeof sp.type === "string" && isMovementType(sp.type) ? sp.type : "";
  const statut = typeof sp.statut === "string" && sp.statut in STATUS_LABELS ? sp.statut : "";
  const depot = typeof sp.depot === "string" ? sp.depot : "";
  const du = typeof sp.du === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.du) ? sp.du : "";
  const au = typeof sp.au === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.au) ? sp.au : "";
  const page = Math.max(1, Number(sp.page) || 1);

  const where: SQL[] = [];
  if (type) where.push(eq(schema.stockMovement.type, type));
  if (statut) where.push(eq(schema.stockMovement.status, statut));
  if (depot) where.push(or(eq(schema.stockMovement.fromWarehouse, depot), eq(schema.stockMovement.toWarehouse, depot))!);
  if (du) where.push(gte(schema.stockMovement.at, new Date(`${du}T00:00:00+01:00`)));
  if (au) where.push(lt(schema.stockMovement.at, new Date(new Date(`${au}T00:00:00+01:00`).getTime() + 86400000)));
  if (q) {
    const like = `%${q}%`;
    where.push(
      or(
        ilike(schema.stockMovement.number, like),
        ilike(schema.product.reference, like),
        ilike(schema.product.designation, like),
        ilike(schema.stockLot.number, like),
        ilike(schema.stockMovement.docRef, like),
      )!,
    );
  }
  const cond = where.length ? and(...where) : undefined;

  const base = () =>
    db
      .select({
        id: schema.stockMovement.id,
        number: schema.stockMovement.number,
        type: schema.stockMovement.type,
        status: schema.stockMovement.status,
        at: schema.stockMovement.at,
        quantity: schema.stockMovement.quantity,
        productId: schema.product.id,
        ref: schema.product.reference,
        designation: schema.product.designation,
        lot: schema.stockLot.number,
        from: fromWh.name,
        fromLoc: schema.stockMovement.fromLocation,
        to: toWh.name,
        toLoc: schema.stockMovement.toLocation,
        by: schema.stockMovement.createdByName,
      })
      .from(schema.stockMovement)
      .innerJoin(schema.product, eq(schema.product.id, schema.stockMovement.productId))
      .leftJoin(schema.stockLot, eq(schema.stockLot.id, schema.stockMovement.lotId))
      .leftJoin(fromWh, eq(fromWh.code, schema.stockMovement.fromWarehouse))
      .leftJoin(toWh, eq(toWh.code, schema.stockMovement.toWarehouse));

  const [{ total }] = await db
    .select({ total: count() })
    .from(schema.stockMovement)
    .innerJoin(schema.product, eq(schema.product.id, schema.stockMovement.productId))
    .leftJoin(schema.stockLot, eq(schema.stockLot.id, schema.stockMovement.lotId))
    .where(cond);
  const rows = await base().where(cond).orderBy(desc(schema.stockMovement.id)).limit(PAGE_SIZE).offset((page - 1) * PAGE_SIZE);
  const waiting = await base().where(or(eq(schema.stockMovement.status, "pending"), eq(schema.stockMovement.status, "in_transit"))).orderBy(desc(schema.stockMovement.id)).limit(50);
  const warehouses = await db.select().from(schema.warehouse);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const link = (p: number) =>
    `/stock/mouvements?${new URLSearchParams({ ...(q && { q }), ...(type && { type }), ...(statut && { statut }), ...(depot && { depot }), ...(du && { du }), ...(au && { au }), page: String(p) })}`;

  return (
    <>
      <PageHeader
        eyebrow="Stock"
        title="Mouvements"
        description="Historique de toutes les entrées, sorties et transferts. Un mouvement validé ne se supprime pas : on l'annule par un contre-mouvement."
        actions={
          can(me, "stock", "create") && (
            <Link href="/stock/mouvements/nouveau" className="btn btn-primary">
              Nouveau mouvement
            </Link>
          )
        }
      />

      {waiting.length > 0 && (
        <section className="card mb-6 border-accent p-5">
          <h2 className="mb-3 font-medium">À traiter</h2>
          <ul className="flex flex-col gap-2 text-sm">
            {waiting.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-2">
                <StatusBadge status={m.status} />
                <Link href={`/stock/mouvements/${m.id}`} className="font-mono hover:text-accent">
                  {m.number}
                </Link>
                <span>
                  {typeLabel(m.type)} · {fmtQty(m.quantity)} × {m.ref}
                  {m.status === "in_transit" ? ` · vers ${m.to}` : ""}
                </span>
                <span className="text-text-3">par {m.by}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <form className="card mb-6 grid items-end gap-3 p-4 sm:grid-cols-3 2xl:grid-cols-[1fr_190px_150px_170px_140px_140px_auto]">
        <label className="field">
          <span>Rechercher (n°, produit, lot, document)</span>
          <input className="input" name="q" defaultValue={q} />
        </label>
        <label className="field">
          <span>Type</span>
          <select className="input" name="type" defaultValue={type}>
            <option value="">Tous</option>
            {Object.entries(MOVEMENT_TYPES).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Statut</span>
          <select className="input" name="statut" defaultValue={statut}>
            <option value="">Tous</option>
            {Object.entries(STATUS_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Dépôt</span>
          <select className="input" name="depot" defaultValue={depot}>
            <option value="">Tous</option>
            {warehouses.map((w) => (
              <option key={w.code} value={w.code}>
                {w.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Du</span>
          <input className="input" type="date" name="du" defaultValue={du} />
        </label>
        <label className="field">
          <span>Au</span>
          <input className="input" type="date" name="au" defaultValue={au} />
        </label>
        <button className="btn btn-ghost">Filtrer</button>
      </form>

      <div className="card overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>N°</th>
              <th>Date</th>
              <th>Type</th>
              <th>Produit</th>
              <th className="text-right">Quantité</th>
              <th>De</th>
              <th>Vers</th>
              <th>Statut</th>
              <th>Par</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={9} className="text-text-3">
                  Aucun mouvement.
                </td>
              </tr>
            )}
            {rows.map((m) => (
              <tr key={m.id}>
                <td className="whitespace-nowrap font-mono text-sm">
                  <Link href={`/stock/mouvements/${m.id}`} className="hover:text-accent">
                    {m.number}
                  </Link>
                </td>
                <td className="whitespace-nowrap text-text-2">{formatDateTime(m.at)}</td>
                <td>{typeLabel(m.type)}</td>
                <td>
                  <Link href={`/stock/produit/${m.productId}`} className="hover:text-accent">
                    {m.ref}
                  </Link>
                  <span className="block text-xs text-text-3">
                    {m.designation}
                    {m.lot && ` · ${m.lot}`}
                  </span>
                </td>
                <td className="text-right">{fmtQty(m.quantity)}</td>
                <td className="text-text-2">
                  {m.from ?? "—"}
                  {m.fromLoc && <span className="block text-xs text-text-3">{m.fromLoc}</span>}
                </td>
                <td className="text-text-2">
                  {m.to ?? "—"}
                  {m.toLoc && <span className="block text-xs text-text-3">{m.toLoc}</span>}
                </td>
                <td><StatusBadge status={m.status} /></td>
                <td className="text-text-2">{m.by}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-4 flex items-center justify-between text-sm text-text-2">
        <span>
          {total} mouvement(s) · page {page} / {pages}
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
