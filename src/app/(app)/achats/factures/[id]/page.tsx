import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm, Field } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { formatDate, formatDateTime } from "@/lib/format";
import { formatMoney, orderTotals } from "@/lib/purchase";
import { fmtQty } from "@/lib/stock-types";
import { NoCosts } from "../../commandes/no-costs";
import { approveInvoiceAction, cancelInvoiceAction } from "../actions";
import { InvoiceBadge } from "../invoice-badge";

export const metadata: Metadata = { title: "Facture fournisseur" };

export default async function InvoicePage({ params }: PageProps<"/achats/factures/[id]">) {
  const me = await requirePermission("purchases", "view");
  if (!me.permissions.has("special:costs")) return <NoCosts />;
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const [row] = await db
    .select({ inv: schema.supplierInvoice, po: schema.purchaseOrder, supplier: schema.supplier })
    .from(schema.supplierInvoice)
    .innerJoin(schema.purchaseOrder, eq(schema.purchaseOrder.id, schema.supplierInvoice.orderId))
    .innerJoin(schema.supplier, eq(schema.supplier.id, schema.supplierInvoice.supplierId))
    .where(eq(schema.supplierInvoice.id, id));
  if (!row) notFound();
  const { inv, po, supplier } = row;
  const lines = await db
    .select({ l: schema.supplierInvoiceLine, ol: schema.purchaseOrderLine, ref: schema.product.reference })
    .from(schema.supplierInvoiceLine)
    .innerJoin(schema.purchaseOrderLine, eq(schema.purchaseOrderLine.id, schema.supplierInvoiceLine.orderLineId))
    .innerJoin(schema.product, eq(schema.product.id, schema.supplierInvoiceLine.productId))
    .where(eq(schema.supplierInvoiceLine.invoiceId, id))
    .orderBy(asc(schema.purchaseOrderLine.position));
  const history = await db
    .select()
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.entity, "supplier_invoice"), eq(schema.auditLog.entityId, String(id))))
    .orderBy(desc(schema.auditLog.at));
  const t = orderTotals(
    lines.map(({ l }) => ({ quantity: Number(l.quantity), unitPrice: Number(l.unitPrice), discountPct: Number(l.discountPct), taxRate: Number(l.taxRate) })),
    Number(inv.shippingCost),
    Number(inv.shippingTaxRate),
    Number(inv.exchangeRate),
  );
  const c = inv.currency;
  const gaps = inv.gaps ? inv.gaps.split("\n") : [];

  return (
    <>
      <PageHeader
        eyebrow={`Facture fournisseur · ${supplier.tradeName}`}
        title={inv.number}
        description={
          <>
            N° fournisseur {inv.supplierRef} · du {formatDate(inv.invoiceDate)}
            {inv.dueDate && <> · échéance {formatDate(inv.dueDate)}</>} · commande{" "}
            <Link href={`/achats/commandes/${po.id}`} className="hover:text-accent">
              {po.number}
            </Link>{" "}
            · <InvoiceBadge status={inv.status} />
          </>
        }
        actions={
          <>
            {inv.fileKey && (
              <a href={`/api/factures-fournisseurs/${id}`} target="_blank" rel="noopener" className="btn btn-ghost">
                Facture scannée
              </a>
            )}
            <Link href="/achats/factures" className="btn btn-ghost">
              Retour
            </Link>
          </>
        }
      />

      {inv.status === "cancelled" && (
        <p className="card mb-6 p-4 text-sm">
          Annulée le {formatDateTime(inv.cancelledAt)} : {inv.cancelReason}
        </p>
      )}
      {gaps.length > 0 && (
        <section className={`card mb-6 p-5 ${inv.status === "pending" ? "border-err/50" : ""}`}>
          <h2 className="mb-2 font-medium">Écarts du rapprochement</h2>
          <ul className="list-disc pl-5 text-sm">
            {gaps.map((g) => (
              <li key={g}>{g}</li>
            ))}
          </ul>
          {inv.status === "pending" && <p className="mt-2 text-xs text-text-3">Cette facture ne pourra être payée qu&apos;après validation de l&apos;écart.</p>}
          {inv.approvedAt && (
            <p className="mt-2 text-sm text-text-2">
              Écart accepté le {formatDateTime(inv.approvedAt)} par {inv.approvedByName} : {inv.approvalNote}
            </p>
          )}
        </section>
      )}

      <div className="grid gap-6 xl:grid-cols-[1fr_320px]">
        <div className="card overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>Ligne</th>
                <th>Produit</th>
                <th className="text-right">Qté facturée</th>
                <th className="text-right">Commandé / reçu</th>
                <th className="text-right">Prix unitaire</th>
                <th className="text-right">Prix commande</th>
                <th className="text-right">Remise</th>
                <th className="text-right">TVA</th>
                <th className="text-right">Total HT</th>
              </tr>
            </thead>
            <tbody>
              {lines.map(({ l, ol, ref }) => (
                <tr key={l.id}>
                  <td className="text-text-3">{ol.position}</td>
                  <td>
                    <span className="font-mono text-sm">{ref}</span>
                    <span className="block text-xs text-text-3">{ol.designation}</span>
                  </td>
                  <td className="text-right">{fmtQty(Number(l.quantity))}</td>
                  <td className="text-right text-text-2">
                    {fmtQty(Number(ol.quantity))} / {fmtQty(Number(ol.receivedQty))}
                  </td>
                  <td className="whitespace-nowrap text-right">{formatMoney(l.unitPrice, c)}</td>
                  <td className="whitespace-nowrap text-right text-text-2">{formatMoney(ol.unitPrice, c)}</td>
                  <td className="text-right">{Number(l.discountPct) ? `${Number(l.discountPct)} %` : "—"}</td>
                  <td className="text-right">{Number(l.taxRate)} %</td>
                  <td className="whitespace-nowrap text-right">{formatMoney(l.lineHt, c)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <aside className="flex flex-col gap-6">
          <dl className="card flex flex-col gap-1 p-5 text-sm">
            {Number(inv.shippingCost) > 0 && (
              <div className="flex justify-between">
                <dt className="text-text-2">dont transport</dt>
                <dd>{formatMoney(inv.shippingCost, c)}</dd>
              </div>
            )}
            <div className="flex justify-between">
              <dt className="text-text-2">Total HT</dt>
              <dd>{formatMoney(inv.totalHt, c)}</dd>
            </div>
            {t.taxes.map((x) => (
              <div key={x.rate} className="flex justify-between">
                <dt className="text-text-2">TVA {x.rate} %</dt>
                <dd>{formatMoney(x.tax, c)}</dd>
              </div>
            ))}
            <div className="flex justify-between font-medium">
              <dt>Total TTC</dt>
              <dd>{formatMoney(inv.totalTtc, c)}</dd>
            </div>
            {c !== "MAD" && (
              <div className="flex justify-between text-text-2">
                <dt>Soit (1 {c} = {Number(inv.exchangeRate)} MAD)</dt>
                <dd>{formatMoney(inv.totalTtcMad, "MAD")}</dd>
              </div>
            )}
          </dl>
          {inv.notes && <p className="card whitespace-pre-line p-5 text-sm">{inv.notes}</p>}
          {inv.status === "pending" && can(me, "purchases", "validate") && (
            <section className="card p-5">
              <h2 className="mb-2 font-medium">Valider l&apos;écart</h2>
              <ActionForm action={approveInvoiceAction.bind(null, id)} submitLabel="Accepter : bon à payer" className="flex flex-col gap-3">
                <Field name="note" label="Justification (avoir attendu, hausse acceptée…)" required />
              </ActionForm>
            </section>
          )}
          {inv.status !== "cancelled" && can(me, "purchases", "edit") && (
            <details className="card p-5">
              <summary className="cursor-pointer font-medium">Annuler la facture</summary>
              <p className="mt-2 text-xs text-text-3">Pour une facture saisie par erreur. Le n° du fournisseur est libéré pour une saisie corrigée.</p>
              <ActionForm action={cancelInvoiceAction.bind(null, id)} submitLabel="Annuler la facture" confirm="Annuler cette facture ?" className="mt-3 flex flex-col gap-3">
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
