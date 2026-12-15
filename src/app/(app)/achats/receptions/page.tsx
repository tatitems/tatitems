import type { Metadata } from "next";
import Link from "next/link";
import { desc, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { formatDate } from "@/lib/format";
import { RECEIVABLE } from "@/lib/receiving";
import { PoBadge } from "../commandes/po-badge";

export const metadata: Metadata = { title: "Réceptions" };

export default async function ReceiptsPage() {
  const me = await requirePermission("purchases", "view");
  const canReceive = can(me, "stock", "create");
  const waiting = await db
    .select({ po: schema.purchaseOrder, supplier: schema.supplier.tradeName })
    .from(schema.purchaseOrder)
    .innerJoin(schema.supplier, eq(schema.supplier.id, schema.purchaseOrder.supplierId))
    .where(inArray(schema.purchaseOrder.status, RECEIVABLE))
    .orderBy(schema.purchaseOrder.expectedDate, schema.purchaseOrder.id);
  const rows = await db
    .select({
      rc: schema.purchaseReceipt,
      po: schema.purchaseOrder.number,
      supplier: schema.supplier.tradeName,
      wh: schema.warehouse.name,
    })
    .from(schema.purchaseReceipt)
    .innerJoin(schema.purchaseOrder, eq(schema.purchaseOrder.id, schema.purchaseReceipt.orderId))
    .innerJoin(schema.supplier, eq(schema.supplier.id, schema.purchaseOrder.supplierId))
    .innerJoin(schema.warehouse, eq(schema.warehouse.code, schema.purchaseReceipt.warehouse))
    .orderBy(desc(schema.purchaseReceipt.id))
    .limit(100);

  return (
    <>
      <PageHeader eyebrow="Achats" title="Réceptions" description="Arrivée des commandes fournisseurs : contrôle, entrée en stock, non-conformes en Quarantaine." />

      <section className="mb-8">
        <p className="eyebrow mb-3">Commandes à réceptionner</p>
        <div className="card overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>Commande</th>
                <th>Fournisseur</th>
                <th>Livraison prévue</th>
                <th>Statut</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {waiting.length === 0 && (
                <tr>
                  <td colSpan={5} className="text-text-3">
                    Aucune commande en attente de réception.
                  </td>
                </tr>
              )}
              {waiting.map(({ po, supplier }) => (
                <tr key={po.id}>
                  <td className="font-mono text-sm">
                    <Link href={`/achats/commandes/${po.id}`} className="hover:text-accent">
                      {po.number}
                    </Link>
                  </td>
                  <td>{supplier}</td>
                  <td className="text-text-2">{po.expectedDate ? formatDate(po.expectedDate) : "—"}</td>
                  <td>
                    <PoBadge status={po.status} />
                  </td>
                  <td className="text-right">
                    {canReceive && (
                      <Link href={`/achats/receptions/nouvelle?commande=${po.id}`} className="btn btn-primary">
                        Réceptionner
                      </Link>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <p className="eyebrow mb-3">Réceptions enregistrées</p>
      <div className="card overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>N°</th>
              <th>Commande</th>
              <th>Fournisseur</th>
              <th>Date</th>
              <th>Dépôt</th>
              <th>BL</th>
              <th>Statut</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={7} className="text-text-3">
                  Aucune réception.
                </td>
              </tr>
            )}
            {rows.map(({ rc, po, supplier, wh }) => (
              <tr key={rc.id}>
                <td className="font-mono text-sm">
                  <Link href={`/achats/receptions/${rc.id}`} className="hover:text-accent">
                    {rc.number}
                  </Link>
                </td>
                <td className="font-mono text-sm">{po}</td>
                <td>{supplier}</td>
                <td className="text-text-2">{formatDate(rc.receivedDate)}</td>
                <td className="text-text-2">{wh}</td>
                <td className="text-text-2">{rc.deliveryNote || "—"}</td>
                <td>
                  <span className={`badge ${rc.status === "cancelled" ? "" : "badge-ok"}`}>{rc.status === "cancelled" ? "Annulée" : "Validée"}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
