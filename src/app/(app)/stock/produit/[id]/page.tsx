import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { aliasedTable, and, asc, desc, eq, ne } from "drizzle-orm";
import { db, schema } from "@/db";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { formatDateTime } from "@/lib/format";
import { formatMad } from "@/lib/pricing";
import { fmtQty, typeLabel } from "@/lib/stock-types";
import { StatusBadge } from "../../status-badge";

export const metadata: Metadata = { title: "Stock du produit" };

const fromWh = aliasedTable(schema.warehouse, "from_wh");
const toWh = aliasedTable(schema.warehouse, "to_wh");

export default async function ProductStockPage({ params }: PageProps<"/stock/produit/[id]">) {
  const me = await requirePermission("stock", "view");
  const showCosts = me.permissions.has("special:costs");
  const { id } = await params;
  const [p] = await db.select().from(schema.product).where(eq(schema.product.id, id));
  if (!p) notFound();

  const lines = await db
    .select({
      warehouse: schema.warehouse.name,
      quarantine: schema.warehouse.quarantine,
      location: schema.stockBalance.location,
      qty: schema.stockBalance.qty,
      reserved: schema.stockBalance.reserved,
      lot: schema.stockLot.number,
      kind: schema.stockLot.kind,
      expiry: schema.stockLot.expiryDate,
      blocked: schema.stockLot.blocked,
    })
    .from(schema.stockBalance)
    .innerJoin(schema.warehouse, eq(schema.warehouse.code, schema.stockBalance.warehouse))
    .leftJoin(schema.stockLot, eq(schema.stockLot.id, schema.stockBalance.lotId))
    .where(and(eq(schema.stockBalance.productId, id), ne(schema.stockBalance.qty, "0")))
    .orderBy(asc(schema.warehouse.name), asc(schema.stockBalance.location), asc(schema.stockLot.expiryDate));

  const moves = await db
    .select({
      id: schema.stockMovement.id,
      number: schema.stockMovement.number,
      type: schema.stockMovement.type,
      status: schema.stockMovement.status,
      at: schema.stockMovement.at,
      quantity: schema.stockMovement.quantity,
      unitCost: schema.stockMovement.unitCost,
      lot: schema.stockLot.number,
      from: fromWh.name,
      to: toWh.name,
      by: schema.stockMovement.createdByName,
    })
    .from(schema.stockMovement)
    .leftJoin(schema.stockLot, eq(schema.stockLot.id, schema.stockMovement.lotId))
    .leftJoin(fromWh, eq(fromWh.code, schema.stockMovement.fromWarehouse))
    .leftJoin(toWh, eq(toWh.code, schema.stockMovement.toWarehouse))
    .where(eq(schema.stockMovement.productId, id))
    .orderBy(desc(schema.stockMovement.id))
    .limit(100);

  const sale = lines.filter((l) => !l.quarantine);
  const physical = sale.reduce((s, l) => s + Number(l.qty), 0);
  const reserved = sale.reduce((s, l) => s + Number(l.reserved), 0);
  const quar = lines.filter((l) => l.quarantine).reduce((s, l) => s + Number(l.qty), 0);
  const transit = moves.filter((m) => m.status === "in_transit").reduce((s, m) => s + Number(m.quantity), 0);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Casablanca" }).format(new Date());

  const cards: [string, string][] = [
    ["Physique (hors Quarantaine)", fmtQty(physical)],
    ["Réservé", fmtQty(reserved)],
    ["Disponible", fmtQty(physical - reserved)],
    ["Quarantaine", fmtQty(quar)],
    ["En transit", fmtQty(transit)],
    ...(showCosts ? ([["Coût moyen pondéré", formatMad(p.avgCost)]] as [string, string][]) : []),
  ];

  return (
    <>
      <PageHeader
        eyebrow={`Stock · ${p.reference}`}
        title={p.designation}
        description={
          <>
            Unité : {p.unitCode} · Minimum : {Number(p.minStock) > 0 ? fmtQty(p.minStock) : "—"} · Suivi :{" "}
            {p.tracking === "lot" ? "par lot" : p.tracking === "serial" ? "par numéro de série" : "aucun"}
          </>
        }
        actions={
          <span className="flex gap-2">
            <Link href={`/catalogue/produits/${p.id}`} className="btn btn-ghost">
              Fiche produit
            </Link>
            {can(me, "stock", "create") && (
              <Link href={`/stock/mouvements/nouveau?produit=${p.id}`} className="btn btn-primary">
                Nouveau mouvement
              </Link>
            )}
          </span>
        }
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-3 xl:grid-cols-6">
        {cards.map(([k, v]) => (
          <div key={k} className="card p-4">
            <p className="text-xs text-text-2">{k}</p>
            <p className="mt-1 text-xl font-medium">{v}</p>
          </div>
        ))}
      </div>

      <p className="eyebrow mb-3">Répartition</p>
      <div className="card mb-8 overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>Dépôt</th>
              <th>Emplacement</th>
              {p.tracking !== "none" && <th>{p.tracking === "serial" ? "N° de série" : "Lot"}</th>}
              {p.tracking !== "none" && <th>Expiration</th>}
              <th className="text-right">Quantité</th>
              <th className="text-right">Réservé</th>
            </tr>
          </thead>
          <tbody>
            {lines.length === 0 && (
              <tr>
                <td colSpan={6} className="text-text-3">
                  Aucun stock.
                </td>
              </tr>
            )}
            {lines.map((l, i) => (
              <tr key={i}>
                <td>
                  {l.warehouse}
                  {l.quarantine && <span className="badge ml-2">Non vendable</span>}
                </td>
                <td className="text-text-2">{l.location || "—"}</td>
                {p.tracking !== "none" && (
                  <td className="font-mono text-sm">
                    {l.lot}
                    {l.blocked && <span className="badge ml-2">Bloqué</span>}
                  </td>
                )}
                {p.tracking !== "none" && (
                  <td className={l.expiry && l.expiry < today ? "text-err" : "text-text-2"}>
                    {l.expiry ?? "—"}
                    {l.expiry && l.expiry < today && " (expiré)"}
                  </td>
                )}
                <td className={`text-right ${Number(l.qty) < 0 ? "text-err" : ""}`}>{fmtQty(l.qty)}</td>
                <td className="text-right text-text-2">{fmtQty(l.reserved)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="eyebrow mb-3">Derniers mouvements</p>
      <div className="card overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>N°</th>
              <th>Date</th>
              <th>Type</th>
              <th className="text-right">Quantité</th>
              <th>De</th>
              <th>Vers</th>
              {showCosts && <th className="text-right">Coût unitaire</th>}
              <th>Statut</th>
              <th>Par</th>
            </tr>
          </thead>
          <tbody>
            {moves.length === 0 && (
              <tr>
                <td colSpan={9} className="text-text-3">
                  Aucun mouvement.
                </td>
              </tr>
            )}
            {moves.map((m) => (
              <tr key={m.id}>
                <td className="whitespace-nowrap font-mono text-sm">
                  <Link href={`/stock/mouvements/${m.id}`} className="hover:text-accent">
                    {m.number}
                  </Link>
                </td>
                <td className="whitespace-nowrap text-text-2">{formatDateTime(m.at)}</td>
                <td>
                  {typeLabel(m.type)}
                  {m.lot && <span className="block text-xs text-text-3">{m.lot}</span>}
                </td>
                <td className="text-right">{fmtQty(m.quantity)}</td>
                <td className="text-text-2">{m.from ?? "—"}</td>
                <td className="text-text-2">{m.to ?? "—"}</td>
                {showCosts && <td className="whitespace-nowrap text-right text-text-2">{formatMad(m.unitCost)}</td>}
                <td>
                  <StatusBadge status={m.status} />
                </td>
                <td className="text-text-2">{m.by}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
