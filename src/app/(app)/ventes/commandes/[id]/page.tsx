import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import { db, schema, type Tx } from "@/db";
import { unpaidInvoicesTotal } from "@/lib/sales-invoice";
import { ActionForm, Field } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { formatDate, formatDateTime } from "@/lib/format";
import { todayMorocco } from "@/lib/lots";
import { formatMoney } from "@/lib/purchase";
import { DELIVERABLE } from "@/lib/delivery";
import { quoteTotals } from "@/lib/quote";
import { CUSTOM_STAGE, deliverable, depositAmount, needsDirection, SO_CANCELLABLE, SO_EDITABLE, SO_OPEN, type CustomStage, type SoStatus } from "@/lib/sales-order";
import { thresholdValue } from "@/lib/settings";
import { fmtQty } from "@/lib/stock-types";
import { invoiceFromOrder } from "../../factures/actions";
import { approveOrder, cancelOrder, finishProduction, recordBalance, recordDeposit, rejectOrder, startProduction, submitOrder } from "../actions";
import { SoBadge } from "../so-badge";

export const metadata: Metadata = { title: "Commande client" };

export default async function OrderPage({ params }: PageProps<"/ventes/commandes/[id]">) {
  const me = await requirePermission("sales", "view");
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const [row] = await db
    .select({ o: schema.salesOrder, customer: schema.customer, quote: schema.quote.number, quoteVersion: schema.quote.version })
    .from(schema.salesOrder)
    .innerJoin(schema.customer, eq(schema.customer.id, schema.salesOrder.customerId))
    .leftJoin(schema.quote, eq(schema.quote.id, schema.salesOrder.quoteId))
    .where(eq(schema.salesOrder.id, id));
  if (!row) notFound();
  const { o, customer } = row;
  const status = o.status as SoStatus;
  const custom = o.kind === "custom";
  const stage = o.customStage as CustomStage;
  const edit = can(me, "sales", "edit");
  const validator = can(me, "sales", "validate");
  const today = todayMorocco();
  const lines = await db
    .select({ l: schema.salesOrderLine, ref: schema.product.reference, unit: schema.product.unitCode })
    .from(schema.salesOrderLine)
    .innerJoin(schema.product, eq(schema.product.id, schema.salesOrderLine.productId))
    .where(eq(schema.salesOrderLine.orderId, id))
    .orderBy(asc(schema.salesOrderLine.position));
  const totals = quoteTotals(lines.map(({ l }) => ({ quantity: Number(l.quantity), unitPrice: Number(l.unitPrice), discountPct: Number(l.discountPct), taxRate: Number(l.taxRate) })));
  const reserved = await db
    .select({ lineId: schema.stockReservation.orderLineId, qty: schema.stockReservation.qty })
    .from(schema.stockReservation)
    .where(inArray(schema.stockReservation.orderLineId, lines.map(({ l }) => l.id).concat(0)));
  const resByLine = new Map<number, number>();
  for (const r of reserved) resByLine.set(r.lineId, (resByLine.get(r.lineId) ?? 0) + Number(r.qty));
  const discountLimit = await thresholdValue("max_discount", 10);
  const open = await db
    .select({ t: schema.salesOrder.totalTtc })
    .from(schema.salesOrder)
    .where(and(eq(schema.salesOrder.customerId, customer.id), inArray(schema.salesOrder.status, SO_OPEN), ne(schema.salesOrder.id, id)));
  const unpaid = await unpaidInvoicesTotal(db as unknown as Tx, customer.id);
  const reasons = needsDirection({ maxDiscount: Number(o.maxDiscount), discountLimit, creditLimit: customer.creditLimit == null ? null : Number(customer.creditLimit), exposure: open.reduce((a, r) => a + Number(r.t), 0) + unpaid, ttc: Number(o.totalTtc) });
  const history = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.entity, "sales_order"), eq(schema.auditLog.entityId, String(id)))).orderBy(desc(schema.auditLog.at)).limit(40);
  const deliveries = await db.select().from(schema.delivery).where(eq(schema.delivery.orderId, id)).orderBy(asc(schema.delivery.id));
  const dep = depositAmount(Number(o.totalTtc), Number(o.depositPct ?? 0));
  const canPay = can(me, "payments", "create");

  return (
    <>
      <PageHeader
        eyebrow={custom ? "Commande sur mesure" : "Commande client"}
        title={o.number}
        description={
          <>
            <Link href={`/crm/clients/${customer.id}`} className="hover:text-accent">
              {customer.name}
            </Link>{" "}
            ({customer.code}) · <SoBadge status={status} />
            {custom && status === "confirmed" && <> · {CUSTOM_STAGE[stage]}</>}
          </>
        }
        actions={
          <>
            {edit && SO_EDITABLE.includes(status) && (
              <Link href={`/ventes/commandes/${id}/modifier`} className="btn btn-ghost">
                Modifier
              </Link>
            )}
            <Link href="/ventes/commandes" className="btn btn-ghost">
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
              <dd>{formatDate(o.orderDate)}</dd>
            </div>
            <div>
              <dt className="text-text-3">Livraison souhaitée</dt>
              <dd>{o.expectedDate ? formatDate(o.expectedDate) : "—"}</dd>
            </div>
            <div>
              <dt className="text-text-3">Devis d&apos;origine</dt>
              <dd>
                {o.quoteId ? (
                  <Link href={`/ventes/devis/${o.quoteId}`} className="hover:text-accent">
                    {row.quote} v{row.quoteVersion}
                  </Link>
                ) : (
                  "—"
                )}
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-text-3">Conditions de paiement</dt>
              <dd>{o.paymentTerms || "—"}</dd>
            </div>
            <div>
              <dt className="text-text-3">Conditions de livraison</dt>
              <dd>{o.deliveryTerms || "—"}</dd>
            </div>
            {custom && (
              <>
                <div>
                  <dt className="text-text-3">Référence de cas du praticien</dt>
                  <dd>{o.caseRef}</dd>
                </div>
                <div>
                  <dt className="text-text-3">Acompte</dt>
                  <dd>
                    {Number(o.depositPct)} % · {formatMoney(dep, "MAD")}
                    {o.depositPaidAt && (
                      <span className="block text-xs text-text-3">
                        encaissé le {formatDate(o.depositPaidAt)} ({o.depositRef})
                      </span>
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-text-3">Solde</dt>
                  <dd>
                    {formatMoney(Number(o.totalTtc) - dep, "MAD")}
                    {o.balancePaidAt && (
                      <span className="block text-xs text-text-3">
                        encaissé le {formatDate(o.balancePaidAt)} ({o.balanceRef})
                      </span>
                    )}
                  </dd>
                </div>
                {(o.productionStartedAt || o.productionDoneAt) && (
                  <div className="sm:col-span-3">
                    <dt className="text-text-3">Fabrication</dt>
                    <dd>
                      {o.productionStartedAt && <>lancée le {formatDate(o.productionStartedAt)}</>}
                      {o.productionDoneAt && <> · terminée le {formatDate(o.productionDoneAt)}</>}
                    </dd>
                  </div>
                )}
              </>
            )}
            {o.notes && (
              <div className="sm:col-span-3">
                <dt className="text-text-3">Notes</dt>
                <dd className="whitespace-pre-line">{o.notes}</dd>
              </div>
            )}
            {status === "cancelled" && (
              <div className="sm:col-span-3">
                <dt className="text-text-3">Annulée le {formatDateTime(o.cancelledAt)}</dt>
                <dd>{o.cancelReason}</dd>
              </div>
            )}
          </dl>

          <div className="card overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Produit</th>
                  <th className="text-right">Quantité</th>
                  <th className="text-right">Réservé</th>
                  <th className="text-right">Livré</th>
                  <th className="text-right">Prix unitaire HT</th>
                  <th className="text-right">Remise</th>
                  <th className="text-right">Total HT</th>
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
                      <span className="block text-xs text-text-3">{l.designation}</span>
                    </td>
                    <td className="whitespace-nowrap text-right">
                      {fmtQty(Number(l.quantity))} {unit}
                    </td>
                    <td className="text-right text-text-2">{resByLine.has(l.id) ? fmtQty(resByLine.get(l.id)!) : "—"}</td>
                    <td className="text-right text-text-2">{fmtQty(Number(l.deliveredQty))}</td>
                    <td className="whitespace-nowrap text-right">{formatMoney(l.unitPrice, "MAD")}</td>
                    <td className="text-right text-text-2">{Number(l.discountPct) ? `${Number(l.discountPct)} %` : "—"}</td>
                    <td className="whitespace-nowrap text-right">{formatMoney(l.lineHt, "MAD")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <dl className="card ml-auto grid w-full max-w-[420px] grid-cols-[1fr_auto] gap-x-6 gap-y-2 p-6 text-sm">
            <dt className="text-text-2">Total HT</dt>
            <dd className="text-right">{formatMoney(totals.ht, "MAD")}</dd>
            {totals.taxes.map((t) => (
              <div key={t.rate} className="contents">
                <dt className="text-text-2">TVA {t.rate} %</dt>
                <dd className="text-right">{formatMoney(t.tax, "MAD")}</dd>
              </div>
            ))}
            <dt className="font-medium">Total TTC</dt>
            <dd className="text-right font-medium">{formatMoney(totals.ttc, "MAD")}</dd>
          </dl>
        </div>

        <aside className="flex flex-col gap-6">
          {status !== "draft" && status !== "cancelled" && can(me, "invoicing", "create") && (
            <section className="card p-5">
              <h2 className="mb-1 font-medium">Facturation</h2>
              <p className="mb-3 text-xs text-text-3">La facture reprend les bons de livraison.{custom ? " L'acompte se facture ici." : ""}</p>
              <div className="flex flex-col gap-3">
                <Link href={`/ventes/factures/nouvelle?client=${o.customerId}`} className="btn btn-ghost">
                  Facturer des bons de livraison
                </Link>
                {custom && status === "confirmed" && (
                  <ActionForm action={invoiceFromOrder.bind(null, id, "deposit")} submitLabel="Facture d'acompte (brouillon)" className="flex flex-col gap-3">
                    {null}
                  </ActionForm>
                )}
                <ActionForm action={invoiceFromOrder.bind(null, id, "proforma")} submitLabel="Facture pro forma (brouillon)" className="flex flex-col gap-3">
                  {null}
                </ActionForm>
              </div>
            </section>
          )}
          {status === "draft" && edit && (
            <section className="card p-5">
              <h2 className="mb-1 font-medium">Confirmer la commande</h2>
              <p className="mb-3 text-xs text-text-3">
                {reasons.length && !validator ? `Validation de la direction requise : ${reasons.join(" ; ")}.` : custom ? "Après confirmation, l'acompte est à encaisser avant la fabrication." : "Le stock disponible sera réservé pour cette commande."}
              </p>
              <ActionForm action={submitOrder.bind(null, id)} submitLabel={reasons.length && !validator ? "Soumettre à la direction" : "Confirmer"}>
                {null}
              </ActionForm>
            </section>
          )}
          {status === "pending" && validator && (
            <section className="card p-5">
              <h2 className="mb-1 font-medium">Validation de la direction</h2>
              <p className="mb-3 text-xs text-text-3">{reasons.length ? reasons.join(" ; ") : "Aucun motif ne subsiste."}</p>
              <ActionForm action={approveOrder.bind(null, id)} submitLabel="Valider et confirmer">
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

          {custom && status === "confirmed" && stage === "deposit_pending" && canPay && (
            <section className="card p-5">
              <h2 className="mb-1 font-medium">Encaisser l&apos;acompte</h2>
              <p className="mb-3 text-xs text-text-3">
                {formatMoney(dep, "MAD")} ({Number(o.depositPct)} %). La fabrication ne se lance qu&apos;après.
              </p>
              <ActionForm action={recordDeposit.bind(null, id)} submitLabel="Acompte encaissé" className="flex flex-col gap-3">
                <Field name="day" label="Date" type="date" defaultValue={today} max={today} required />
                <Field name="ref" label="Référence du paiement" required />
              </ActionForm>
            </section>
          )}
          {custom && status === "confirmed" && stage === "deposit_paid" && edit && (
            <section className="card p-5">
              <h2 className="mb-1 font-medium">Lancer la fabrication</h2>
              <ActionForm action={startProduction.bind(null, id)} submitLabel="Fabrication lancée" className="flex flex-col gap-3">
                <Field name="day" label="Date" type="date" defaultValue={today} max={today} required />
              </ActionForm>
            </section>
          )}
          {custom && status === "confirmed" && stage === "in_production" && edit && (
            <section className="card p-5">
              <h2 className="mb-1 font-medium">Fabrication terminée</h2>
              <ActionForm action={finishProduction.bind(null, id)} submitLabel="Fabrication terminée" className="flex flex-col gap-3">
                <Field name="day" label="Date" type="date" defaultValue={today} max={today} required />
              </ActionForm>
            </section>
          )}
          {custom && status === "confirmed" && stage === "balance_pending" && canPay && (
            <section className="card p-5">
              <h2 className="mb-1 font-medium">Encaisser le solde</h2>
              <p className="mb-3 text-xs text-text-3">{formatMoney(Number(o.totalTtc) - dep, "MAD")}. La livraison n&apos;a lieu qu&apos;après.</p>
              <ActionForm action={recordBalance.bind(null, id)} submitLabel="Solde encaissé" className="flex flex-col gap-3">
                <Field name="day" label="Date" type="date" defaultValue={today} max={today} required />
                <Field name="ref" label="Référence du paiement" required />
              </ActionForm>
            </section>
          )}
          {DELIVERABLE.includes(status) && edit && deliverable(o.kind, o.customStage) && (
            <section className="card p-5">
              <h2 className="mb-1 font-medium">Livrer</h2>
              <p className="mb-3 text-xs text-text-3">Bon de livraison numéroté : choix des lots ou séries, sortie du stock.</p>
              <Link href={`/ventes/livraisons/nouvelle?commande=${id}`} className="btn btn-primary">
                Créer un bon de livraison
              </Link>
            </section>
          )}
          {DELIVERABLE.includes(status) && custom && !deliverable(o.kind, o.customStage) && <p className="card p-5 text-sm text-text-2">Livraison possible après paiement du solde.</p>}
          {deliveries.length > 0 && (
            <section className="card p-5">
              <h2 className="mb-3 font-medium">Bons de livraison</h2>
              <ul className="flex flex-col gap-2 text-sm">
                {deliveries.map((x) => (
                  <li key={x.id} className="flex items-center justify-between gap-2">
                    <Link href={`/ventes/livraisons/${x.id}`} className="font-mono hover:text-accent">
                      {x.number}
                    </Link>
                    <span className="text-text-2">{formatDate(x.deliveryDate)}</span>
                    <span className={`badge ${x.status === "cancelled" ? "" : "badge-ok"}`}>{x.status === "cancelled" ? "Annulé" : "Livré"}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {SO_CANCELLABLE.includes(status) && edit && (
            <details className="card p-5">
              <summary className="cursor-pointer font-medium">Annuler la commande</summary>
              <ActionForm action={cancelOrder.bind(null, id)} submitLabel="Annuler la commande" confirm="Annuler cette commande ? Les réservations sont libérées et le numéro reste au registre." className="mt-3 flex flex-col gap-3">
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
