import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm, Field } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { formatDate, formatDateTime } from "@/lib/format";
import { RETURN_STATUS, type ReturnStatus } from "@/lib/customer-return";
import { fmtQty } from "@/lib/stock-types";
import { attachSigned, cancelDeliveryAction } from "../actions";

export const metadata: Metadata = { title: "Bon de livraison" };

export default async function DeliveryPage({ params }: PageProps<"/ventes/livraisons/[id]">) {
  const me = await requirePermission("sales", "view");
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const [row] = await db
    .select({ d: schema.delivery, order: schema.salesOrder.number, customer: schema.customer })
    .from(schema.delivery)
    .innerJoin(schema.salesOrder, eq(schema.salesOrder.id, schema.delivery.orderId))
    .innerJoin(schema.customer, eq(schema.customer.id, schema.delivery.customerId))
    .where(eq(schema.delivery.id, id));
  if (!row) notFound();
  const { d, customer } = row;
  const picks = await db
    .select({ k: schema.deliveryPick, ref: schema.product.reference, designation: schema.product.designation, unit: schema.product.unitCode, lot: schema.stockLot.number, expiry: schema.stockLot.expiryDate, kind: schema.stockLot.kind, mv: schema.stockMovement.number })
    .from(schema.deliveryPick)
    .innerJoin(schema.product, eq(schema.product.id, schema.deliveryPick.productId))
    .leftJoin(schema.stockLot, eq(schema.stockLot.id, schema.deliveryPick.lotId))
    .leftJoin(schema.stockMovement, eq(schema.stockMovement.id, schema.deliveryPick.movementId))
    .where(eq(schema.deliveryPick.deliveryId, id))
    .orderBy(asc(schema.deliveryPick.id));
  const items = await db
    .select({ i: schema.deliveryItem, ref: schema.product.reference, designation: schema.salesOrderLine.designation, unit: schema.product.unitCode })
    .from(schema.deliveryItem)
    .innerJoin(schema.salesOrderLine, eq(schema.salesOrderLine.id, schema.deliveryItem.orderLineId))
    .innerJoin(schema.product, eq(schema.product.id, schema.salesOrderLine.productId))
    .where(eq(schema.deliveryItem.deliveryId, id))
    .orderBy(asc(schema.deliveryItem.id));
  const history = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.entity, "delivery"), eq(schema.auditLog.entityId, String(id)))).orderBy(desc(schema.auditLog.at)).limit(30);
  const returns = await db.select().from(schema.customerReturn).where(eq(schema.customerReturn.deliveryId, id)).orderBy(asc(schema.customerReturn.id));
  const cancelled = d.status === "cancelled";

  return (
    <>
      <PageHeader
        eyebrow="Bon de livraison"
        title={d.number}
        description={
          <>
            <Link href={`/ventes/commandes/${d.orderId}`} className="hover:text-accent">
              {row.order}
            </Link>{" "}
            ·{" "}
            <Link href={`/crm/clients/${customer.id}`} className="hover:text-accent">
              {customer.name}
            </Link>{" "}
            · <span className={`badge ${cancelled ? "" : "badge-ok"}`}>{cancelled ? "Annulé" : "Livré"}</span>
          </>
        }
        actions={
          <>
            {!cancelled && (
              <Link href={`/ventes/livraisons/${id}/imprimer`} className="btn btn-ghost" target="_blank">
                Imprimer le bon
              </Link>
            )}
            <Link href="/ventes/livraisons" className="btn btn-ghost">
              Retour
            </Link>
          </>
        }
      />
      <div className="grid gap-6 xl:grid-cols-[1fr_320px]">
        <div className="flex min-w-0 flex-col gap-6">
          <dl className="card grid gap-x-8 gap-y-3 p-6 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-text-3">Date de livraison</dt>
              <dd>{formatDate(d.deliveryDate)}</dd>
            </div>
            <div>
              <dt className="text-text-3">Créé par</dt>
              <dd>{d.createdByName}</dd>
            </div>
            <div>
              <dt className="text-text-3">Bon signé</dt>
              <dd>
                {d.signedKey ? (
                  <a href={`/api/bons-livraison/${id}`} target="_blank" className="text-accent">
                    {d.signedName ?? "Voir le bon"}
                  </a>
                ) : (
                  "Pas encore joint"
                )}
              </dd>
            </div>
            {d.notes && (
              <div className="sm:col-span-3">
                <dt className="text-text-3">Notes</dt>
                <dd className="whitespace-pre-line">{d.notes}</dd>
              </div>
            )}
            {cancelled && (
              <div className="sm:col-span-3">
                <dt className="text-text-3">Annulé le {formatDateTime(d.cancelledAt)}</dt>
                <dd>{d.cancelReason}</dd>
              </div>
            )}
          </dl>
          <div className="card overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Produit</th>
                  <th className="text-right">Quantité livrée</th>
                </tr>
              </thead>
              <tbody>
                {items.map(({ i, ref, designation, unit }) => (
                  <tr key={i.id}>
                    <td>
                      <span className="font-mono text-sm">{ref}</span>
                      <span className="block text-xs text-text-3">{designation}</span>
                    </td>
                    <td className="text-right">
                      {fmtQty(Number(i.quantity))} {unit}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {picks.length > 0 && (
            <section>
              <p className="eyebrow mb-3">Lots et numéros de série remis</p>
              <div className="card overflow-x-auto">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Produit</th>
                      <th>Lot ou série</th>
                      <th>Expiration</th>
                      <th className="text-right">Quantité</th>
                      <th>Mouvement</th>
                    </tr>
                  </thead>
                  <tbody>
                    {picks.map(({ k, ref, unit, lot, expiry, mv }) => (
                      <tr key={k.id}>
                        <td className="font-mono text-sm">{ref}</td>
                        <td>{lot ?? "—"}</td>
                        <td className="text-text-2">{expiry ? formatDate(expiry) : "—"}</td>
                        <td className="text-right">
                          {fmtQty(Number(k.quantity))} {unit}
                        </td>
                        <td className="font-mono text-xs text-text-3">{mv}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>
        <aside className="flex flex-col gap-6">
          {!cancelled && can(me, "sales", "create") && picks.length > 0 && (
            <section className="card p-5">
              <h2 className="mb-1 font-medium">Retour du client</h2>
              <p className="mb-3 text-xs text-text-3">Les produits retournés entrent en Quarantaine, référencés à ce bon et à leur lot.</p>
              <Link href={`/ventes/retours/nouveau?bon=${id}`} className="btn btn-ghost">
                Enregistrer un retour
              </Link>
            </section>
          )}
          {d.invoiceId && (
            <p className="card p-4 text-sm text-text-2">
              Facturé :{" "}
              <Link href={`/ventes/factures/${d.invoiceId}`} className="text-accent">
                voir la facture
              </Link>
            </p>
          )}
          {returns.length > 0 && (
            <section className="card p-5">
              <h2 className="mb-3 font-medium">Retours</h2>
              <ul className="flex flex-col gap-2 text-sm">
                {returns.map((x) => (
                  <li key={x.id} className="flex items-center justify-between gap-2">
                    <Link href={`/ventes/retours/${x.id}`} className="font-mono hover:text-accent">
                      {x.number}
                    </Link>
                    <span className={`badge ${RETURN_STATUS[x.status as ReturnStatus]?.tone ?? ""}`}>{RETURN_STATUS[x.status as ReturnStatus]?.label ?? x.status}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {!cancelled && can(me, "sales", "edit") && (
            <section className="card p-5">
              <h2 className="mb-1 font-medium">Bon signé par le client</h2>
              <p className="mb-3 text-xs text-text-3">Photo ou scan (JPEG, PNG, WebP ou PDF, 10 Mo au plus). Un nouveau fichier remplace le précédent.</p>
              <ActionForm action={attachSigned.bind(null, id)} submitLabel="Joindre le bon signé" className="flex flex-col gap-3">
                <Field name="file" label="Fichier" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" required />
              </ActionForm>
            </section>
          )}
          {!cancelled && can(me, "sales", "validate") && (
            <details className="card p-5">
              <summary className="cursor-pointer font-medium">Annuler le bon</summary>
              <p className="mt-2 text-xs text-text-3">Le stock est remis par des contre-mouvements et la commande redevient à livrer.</p>
              <ActionForm action={cancelDeliveryAction.bind(null, id)} submitLabel="Annuler le bon" confirm="Annuler ce bon ? Le stock sort de nouveau de la livraison et revient en dépôt." className="mt-3 flex flex-col gap-3">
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
