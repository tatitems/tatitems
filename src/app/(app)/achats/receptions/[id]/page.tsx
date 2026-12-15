import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm, Field } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { formatDate, formatDateTime } from "@/lib/format";
import { formatMad } from "@/lib/pricing";
import { fmtQty } from "@/lib/stock-types";
import { cancelReceiptAction } from "../actions";

export const metadata: Metadata = { title: "Réception" };

export default async function ReceiptPage({ params }: PageProps<"/achats/receptions/[id]">) {
  const me = await requirePermission("purchases", "view");
  const costs = me.permissions.has("special:costs");
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const [row] = await db
    .select({ rc: schema.purchaseReceipt, po: schema.purchaseOrder, supplier: schema.supplier, wh: schema.warehouse.name })
    .from(schema.purchaseReceipt)
    .innerJoin(schema.purchaseOrder, eq(schema.purchaseOrder.id, schema.purchaseReceipt.orderId))
    .innerJoin(schema.supplier, eq(schema.supplier.id, schema.purchaseOrder.supplierId))
    .innerJoin(schema.warehouse, eq(schema.warehouse.code, schema.purchaseReceipt.warehouse))
    .where(eq(schema.purchaseReceipt.id, id));
  if (!row) notFound();
  const { rc, po, supplier } = row;
  const lines = await db
    .select({ r: schema.purchaseReceiptLine, ref: schema.product.reference, unit: schema.product.unitCode, pos: schema.purchaseOrderLine.position, designation: schema.purchaseOrderLine.designation, lot: schema.stockLot.number, lotExp: schema.stockLot.expiryDate, mv: schema.stockMovement.number })
    .from(schema.purchaseReceiptLine)
    .innerJoin(schema.product, eq(schema.product.id, schema.purchaseReceiptLine.productId))
    .innerJoin(schema.purchaseOrderLine, eq(schema.purchaseOrderLine.id, schema.purchaseReceiptLine.orderLineId))
    .leftJoin(schema.stockLot, eq(schema.stockLot.id, schema.purchaseReceiptLine.lotId))
    .leftJoin(schema.stockMovement, eq(schema.stockMovement.id, schema.purchaseReceiptLine.movementId))
    .where(eq(schema.purchaseReceiptLine.receiptId, id))
    .orderBy(asc(schema.purchaseOrderLine.position), asc(schema.purchaseReceiptLine.id));
  const history = await db
    .select()
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.entity, "purchase_receipt"), eq(schema.auditLog.entityId, String(id))))
    .orderBy(desc(schema.auditLog.at));
  const bad = lines.filter((x) => !x.r.conforming);
  const cancelled = rc.status === "cancelled";

  return (
    <>
      <PageHeader
        eyebrow={`Réception · ${supplier.tradeName}`}
        title={rc.number}
        description={
          <>
            Commande{" "}
            <Link href={`/achats/commandes/${po.id}`} className="hover:text-accent">
              {po.number}
            </Link>{" "}
            · reçue le {formatDate(rc.receivedDate)} dans « {row.wh} »{rc.deliveryNote && <> · BL {rc.deliveryNote}</>} ·{" "}
            <span className={`badge ${cancelled ? "" : "badge-ok"}`}>{cancelled ? "Annulée" : "Validée"}</span>
          </>
        }
        actions={
          <Link href="/achats/receptions" className="btn btn-ghost">
            Retour
          </Link>
        }
      />

      {cancelled && (
        <p className="card mb-6 p-4 text-sm">
          Annulée le {formatDateTime(rc.cancelledAt)} par {rc.cancelledByName} : {rc.cancelReason}
        </p>
      )}
      {bad.length > 0 && !cancelled && (
        <p className="card mb-6 border-err/50 p-4 text-sm">
          {bad.length} ligne(s) non conforme(s) mises en Quarantaine.{" "}
          <Link href="/stock/quarantaine" className="text-accent underline">
            Voir la Quarantaine
          </Link>
        </p>
      )}

      <div className="grid gap-6 xl:grid-cols-[1fr_320px]">
        <div className="card overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>Ligne</th>
                <th>Produit</th>
                <th>Lot / série</th>
                <th className="text-right">Quantité</th>
                <th>Contrôle</th>
                <th>Mouvement</th>
                {costs && <th className="text-right">Coût unitaire</th>}
              </tr>
            </thead>
            <tbody>
              {lines.map(({ r, ref, unit, pos, designation, lot, lotExp, mv }) => (
                <tr key={r.id}>
                  <td className="text-text-3">{pos}</td>
                  <td>
                    <span className="font-mono text-sm">{ref}</span>
                    <span className="block text-xs text-text-3">{designation}</span>
                  </td>
                  <td className="text-sm">
                    {r.lotId ? (
                      <Link href={`/stock/lots/${r.lotId}`} className="hover:text-accent">
                        {lot}
                      </Link>
                    ) : (
                      "—"
                    )}
                    {lotExp && <span className="block text-xs text-text-3">exp. {lotExp}</span>}
                  </td>
                  <td className="whitespace-nowrap text-right">
                    {fmtQty(Number(r.quantity))} {unit}
                  </td>
                  <td className="text-sm">
                    {r.conforming ? (
                      <span className="badge badge-ok">Conforme</span>
                    ) : (
                      <>
                        <span className="badge">Quarantaine</span>
                        <span className="block text-xs text-text-3">{r.issue}</span>
                      </>
                    )}
                  </td>
                  <td className="font-mono text-sm">
                    {r.movementId ? (
                      <Link href={`/stock/mouvements/${r.movementId}`} className="hover:text-accent">
                        {mv}
                      </Link>
                    ) : (
                      "—"
                    )}
                  </td>
                  {costs && <td className="whitespace-nowrap text-right text-text-2">{formatMad(r.unitCostMad)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
          {costs && <p className="p-4 text-xs text-text-3">Coût d&apos;entrée : prix net converti au taux de la commande, transport de la commande réparti au prorata de la valeur.</p>}
        </div>

        <aside className="flex flex-col gap-6">
          {rc.comment && <p className="card whitespace-pre-line p-5 text-sm">{rc.comment}</p>}
          {!cancelled && can(me, "stock", "validate") && (
            <details className="card p-5">
              <summary className="cursor-pointer font-medium">Annuler la réception</summary>
              <p className="mt-2 text-xs text-text-3">Pour une réception saisie par erreur : chaque entrée reçoit son contre-mouvement. Impossible si le stock a déjà été livré ou déplacé.</p>
              <ActionForm action={cancelReceiptAction.bind(null, id)} submitLabel="Annuler la réception" confirm="Annuler cette réception ? Le stock reçu sera retiré." className="mt-3 flex flex-col gap-3">
                <Field name="why" label="Raison" required />
              </ActionForm>
            </details>
          )}
          <section className="card p-5">
            <h2 className="mb-3 font-medium">Historique</h2>
            <ul className="flex flex-col gap-3 text-sm">
              {history.map((h) => (
                <li key={h.id}>
                  <span className="block text-xs text-text-3">
                    {formatDateTime(h.at)} · {h.userName}
                  </span>
                  {h.summary}
                </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>
    </>
  );
}
