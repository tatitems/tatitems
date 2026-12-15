import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm, Field } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { countryName } from "@/lib/countries";
import { formatDate, formatDateTime } from "@/lib/format";
import { CANCELLABLE, EDITABLE, formatMoney, orderTotals, type PoStatus } from "@/lib/purchase";
import { RECEIVABLE } from "@/lib/receiving";
import { INVOICEABLE } from "@/lib/supplier-invoice";
import { InvoiceBadge } from "../../factures/invoice-badge";
import { thresholdValue } from "@/lib/settings";
import { fmtQty } from "@/lib/stock-types";
import { approveOrder, cancelOrder, markSent, rejectOrder, submitOrder } from "../actions";
import { PoBadge } from "../po-badge";

export const metadata: Metadata = { title: "Commande fournisseur" };

export default async function OrderPage({ params }: PageProps<"/achats/commandes/[id]">) {
  const me = await requirePermission("purchases", "view");
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const [row] = await db
    .select({ po: schema.purchaseOrder, sup: schema.supplier, wh: schema.warehouse.name })
    .from(schema.purchaseOrder)
    .innerJoin(schema.supplier, eq(schema.supplier.id, schema.purchaseOrder.supplierId))
    .leftJoin(schema.warehouse, eq(schema.warehouse.code, schema.purchaseOrder.deliveryWarehouse))
    .where(eq(schema.purchaseOrder.id, id));
  if (!row) notFound();
  const { po, sup } = row;
  const status = po.status as PoStatus;
  const costs = me.permissions.has("special:costs");
  const buyer = costs && can(me, "purchases", "edit");
  const validator = can(me, "purchases", "validate");
  const lines = await db
    .select({ l: schema.purchaseOrderLine, ref: schema.product.reference, unit: schema.product.unitCode })
    .from(schema.purchaseOrderLine)
    .innerJoin(schema.product, eq(schema.product.id, schema.purchaseOrderLine.productId))
    .where(eq(schema.purchaseOrderLine.orderId, id))
    .orderBy(asc(schema.purchaseOrderLine.position));
  const totals = orderTotals(
    lines.map(({ l }) => ({ quantity: Number(l.quantity), unitPrice: Number(l.unitPrice), discountPct: Number(l.discountPct), taxRate: Number(l.taxRate) })),
    Number(po.shippingCost),
    Number(po.shippingTaxRate),
    Number(po.exchangeRate),
  );
  const limit = await thresholdValue("purchase_order", 50000);
  const invoices = await db.select().from(schema.supplierInvoice).where(eq(schema.supplierInvoice.orderId, id)).orderBy(asc(schema.supplierInvoice.id));
  const receipts = await db.select().from(schema.purchaseReceipt).where(eq(schema.purchaseReceipt.orderId, id)).orderBy(asc(schema.purchaseReceipt.id));
  const over = Number(po.totalHtMad) > limit;
  const history = await db
    .select()
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.entity, "purchase_order"), eq(schema.auditLog.entityId, String(id))))
    .orderBy(desc(schema.auditLog.at))
    .limit(30);
  const cur = po.currency;

  return (
    <>
      <PageHeader
        eyebrow="Commande fournisseur"
        title={po.number}
        description={
          <>
            <Link href={`/achats/fournisseurs/${sup.id}`} className="hover:text-accent">
              {sup.tradeName}
            </Link>{" "}
            · {countryName(sup.country)} · <PoBadge status={status} />
          </>
        }
        actions={
          <>
            {costs && (
              <Link href={`/achats/commandes/${id}/imprimer`} className="btn btn-ghost" target="_blank">
                Bon de commande ({po.docLanguage === "en" ? "anglais" : "français"})
              </Link>
            )}
            {RECEIVABLE.includes(status) && can(me, "stock", "create") && (
              <Link href={`/achats/receptions/nouvelle?commande=${id}`} className="btn btn-primary">
                Réceptionner
              </Link>
            )}
            {costs && INVOICEABLE.includes(status) && can(me, "purchases", "create") && (
              <Link href={`/achats/factures/nouvelle?commande=${id}`} className="btn btn-ghost">
                Saisir la facture
              </Link>
            )}
            {buyer && EDITABLE.includes(status) && (
              <Link href={`/achats/commandes/${id}/modifier`} className="btn btn-ghost">
                Modifier
              </Link>
            )}
            <Link href="/achats/commandes" className="btn btn-ghost">
              Retour
            </Link>
          </>
        }
      />

      <div className="grid gap-6 xl:grid-cols-[1fr_320px]">
        <div className="flex min-w-0 flex-col gap-6">
          <dl className="card grid gap-x-8 gap-y-3 p-6 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-text-3">Date de commande</dt>
              <dd>{formatDate(po.orderDate)}</dd>
            </div>
            <div>
              <dt className="text-text-3">Livraison prévue</dt>
              <dd>{po.expectedDate ? formatDate(po.expectedDate) : "—"}</dd>
            </div>
            <div>
              <dt className="text-text-3">Dépôt de livraison</dt>
              <dd>{row.wh ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-text-3">Devise</dt>
              <dd>
                {cur}
                {cur !== "MAD" && costs && <span className="text-text-3"> · 1 {cur} = {Number(po.exchangeRate)} MAD</span>}
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-text-3">Conditions de paiement</dt>
              <dd>{po.paymentTerms || "—"}</dd>
            </div>
            {po.notes && (
              <div className="sm:col-span-3">
                <dt className="text-text-3">Notes</dt>
                <dd className="whitespace-pre-line">{po.notes}</dd>
              </div>
            )}
            {status === "cancelled" && (
              <div className="sm:col-span-3">
                <dt className="text-text-3">Annulée le {formatDateTime(po.cancelledAt)}</dt>
                <dd>{po.cancelReason}</dd>
              </div>
            )}
          </dl>

          <div className="card overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Produit</th>
                  <th className="text-right">Commandé</th>
                  <th className="text-right">Reçu</th>
                  {costs && (
                    <>
                      <th className="text-right">Prix unitaire HT</th>
                      <th className="text-right">Remise</th>
                      <th className="text-right">TVA</th>
                      <th className="text-right">Total HT</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {lines.map(({ l, ref, unit }) => (
                  <tr key={l.id}>
                    <td className="text-text-3">{l.position}</td>
                    <td>
                      <Link href={`/catalogue/produits/${l.productId}`} className="font-mono text-sm hover:text-accent">
                        {ref}
                      </Link>
                      <span className="block text-xs text-text-3">
                        {l.designation}
                        {l.supplierRef && <> · réf. fournisseur {l.supplierRef}</>}
                      </span>
                    </td>
                    <td className="whitespace-nowrap text-right">
                      {fmtQty(Number(l.quantity))} {unit}
                    </td>
                    <td className="text-right text-text-2">{fmtQty(Number(l.receivedQty))}</td>
                    {costs && (
                      <>
                        <td className="whitespace-nowrap text-right">{formatMoney(l.unitPrice, cur)}</td>
                        <td className="text-right text-text-2">{Number(l.discountPct) ? `${Number(l.discountPct)} %` : "—"}</td>
                        <td className="text-right text-text-2">{Number(l.taxRate)} %</td>
                        <td className="whitespace-nowrap text-right">{formatMoney(l.lineHt, cur)}</td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {receipts.length > 0 && (
            <section>
              <p className="eyebrow mb-3">Réceptions</p>
              <ul className="card divide-y divide-line">
                {receipts.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
                    <Link href={`/achats/receptions/${r.id}`} className="font-mono hover:text-accent">
                      {r.number}
                    </Link>
                    <span className="text-text-2">
                      {formatDate(r.receivedDate)}
                      {r.deliveryNote && <> · BL {r.deliveryNote}</>}
                    </span>
                    <span className={`badge ${r.status === "cancelled" ? "" : "badge-ok"}`}>{r.status === "cancelled" ? "Annulée" : "Validée"}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {costs && invoices.length > 0 && (
            <section>
              <p className="eyebrow mb-3">Factures fournisseur</p>
              <ul className="card divide-y divide-line">
                {invoices.map((v) => (
                  <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
                    <Link href={`/achats/factures/${v.id}`} className="font-mono hover:text-accent">
                      {v.number}
                    </Link>
                    <span className="text-text-2">
                      n° {v.supplierRef} · {formatDate(v.invoiceDate)} · {formatMoney(v.totalTtc, v.currency)}
                    </span>
                    <InvoiceBadge status={v.status} />
                  </li>
                ))}
              </ul>
            </section>
          )}

          {costs ? (
            <dl className="card ml-auto grid w-full max-w-[420px] grid-cols-[1fr_auto] gap-x-6 gap-y-2 p-6 text-sm">
              {Number(po.shippingCost) > 0 && (
                <>
                  <dt className="text-text-2">Frais de transport HT</dt>
                  <dd className="text-right">{formatMoney(po.shippingCost, cur)}</dd>
                </>
              )}
              <dt className="text-text-2">Total HT</dt>
              <dd className="text-right">{formatMoney(totals.ht, cur)}</dd>
              {totals.taxes.map((t) => (
                <div key={t.rate} className="contents">
                  <dt className="text-text-2">TVA {t.rate} %</dt>
                  <dd className="text-right">{formatMoney(t.tax, cur)}</dd>
                </div>
              ))}
              <dt className="font-medium">Total TTC</dt>
              <dd className="text-right font-medium">{formatMoney(totals.ttc, cur)}</dd>
              {cur !== "MAD" && (
                <>
                  <dt className="text-text-3">Total HT en dirhams</dt>
                  <dd className="text-right text-text-3">{formatMoney(po.totalHtMad, "MAD")}</dd>
                </>
              )}
            </dl>
          ) : (
            <p className="text-sm text-text-3">Montants masqués : réservés aux personnes autorisées à voir les coûts.</p>
          )}
        </div>

        <aside className="flex flex-col gap-6">
          {status === "draft" && buyer && (
            <section className="card p-5">
              <h2 className="mb-1 font-medium">Valider la commande</h2>
              <p className="mb-3 text-xs text-text-3">
                {over && !validator
                  ? `Total ${formatMoney(po.totalHtMad, "MAD")} HT, au-delà du seuil de ${formatMoney(limit, "MAD")} : elle partira en validation à la direction.`
                  : "La commande sera validée et pourra être envoyée au fournisseur."}
              </p>
              <ActionForm action={submitOrder.bind(null, id)} submitLabel={over && !validator ? "Soumettre à la direction" : "Valider"}>
                {null}
              </ActionForm>
            </section>
          )}
          {status === "pending" && validator && (
            <section className="card p-5">
              <h2 className="mb-1 font-medium">Validation de la direction</h2>
              <p className="mb-3 text-xs text-text-3">Total {formatMoney(po.totalHtMad, "MAD")} HT, au-delà du seuil de {formatMoney(limit, "MAD")}.</p>
              <ActionForm action={approveOrder.bind(null, id)} submitLabel="Valider la commande">
                {null}
              </ActionForm>
              <details className="mt-4">
                <summary className="cursor-pointer text-sm">Refuser</summary>
                <ActionForm action={rejectOrder.bind(null, id)} submitLabel="Renvoyer en brouillon" className="mt-3 flex flex-col gap-3">
                  <Field name="why" label="Raison" required />
                </ActionForm>
              </details>
            </section>
          )}
          {status === "pending" && !validator && <p className="card p-5 text-sm text-text-2">En attente de la validation de la direction.</p>}
          {status === "approved" && can(me, "purchases", "edit") && (
            <section className="card p-5">
              <h2 className="mb-1 font-medium">Envoi au fournisseur</h2>
              <p className="mb-3 text-xs text-text-3">Imprimez ou enregistrez le bon en PDF, envoyez-le, puis marquez la commande envoyée.</p>
              <ActionForm action={markSent.bind(null, id)} submitLabel="Marquer envoyée">
                {null}
              </ActionForm>
            </section>
          )}
          {CANCELLABLE.includes(status) && can(me, "purchases", "edit") && (
            <details className="card p-5">
              <summary className="cursor-pointer font-medium">Annuler la commande</summary>
              <ActionForm action={cancelOrder.bind(null, id)} submitLabel="Annuler la commande" confirm="Annuler cette commande ? Son numéro reste au registre." className="mt-3 flex flex-col gap-3">
                <Field name="why" label="Raison" required />
              </ActionForm>
            </details>
          )}

          <section className="card p-5">
            <h2 className="mb-3 font-medium">Historique</h2>
            <ul className="flex flex-col gap-3 text-sm">
              <li className="text-text-2">
                {formatDateTime(po.createdAt)} · créée par {po.createdByName}
              </li>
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
