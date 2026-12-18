import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq } from "drizzle-orm";
import { db, schema, type Tx } from "@/db";
import { creditableLines } from "@/lib/sales-invoice";
import { ActionForm, Field, TextAreaField } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { formatDate, formatDateTime } from "@/lib/format";
import { KIND_LABEL, PURPOSE_LABEL } from "@/lib/invoice-rules";
import { todayMorocco } from "@/lib/lots";
import { formatMad } from "@/lib/pricing";
import { quoteTotals } from "@/lib/quote";
import { deleteDraftAction, issueCreditNote, saveInvoiceDraft, sendInvoiceAction, validateInvoiceAction } from "../actions";
import { InvoiceBadge } from "../invoice-badge";

export const metadata: Metadata = { title: "Facture" };

export default async function InvoicePage({ params }: PageProps<"/ventes/factures/[id]">) {
  const me = await requirePermission("invoicing", "view");
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const [row] = await db
    .select({ i: schema.salesInvoice, customer: schema.customer, order: schema.salesOrder.number })
    .from(schema.salesInvoice)
    .innerJoin(schema.customer, eq(schema.customer.id, schema.salesInvoice.customerId))
    .leftJoin(schema.salesOrder, eq(schema.salesOrder.id, schema.salesInvoice.orderId))
    .where(eq(schema.salesInvoice.id, id));
  if (!row) notFound();
  const { i, customer } = row;
  const lines = await db.select().from(schema.salesInvoiceLine).where(eq(schema.salesInvoiceLine.invoiceId, id)).orderBy(asc(schema.salesInvoiceLine.position));
  const dels = await db.select({ id: schema.delivery.id, number: schema.delivery.number }).from(schema.delivery).where(eq(schema.delivery.invoiceId, id)).orderBy(asc(schema.delivery.id));
  const history = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.entity, "sales_invoice"), eq(schema.auditLog.entityId, String(id)))).orderBy(desc(schema.auditLog.at)).limit(30);
  const pays = await db
    .select({ a: schema.paymentAllocation, number: schema.customerPayment.number, pid: schema.customerPayment.id, status: schema.customerPayment.status })
    .from(schema.paymentAllocation)
    .innerJoin(schema.customerPayment, eq(schema.customerPayment.id, schema.paymentAllocation.paymentId))
    .where(eq(schema.paymentAllocation.invoiceId, id))
    .orderBy(asc(schema.paymentAllocation.id));
  const totals = quoteTotals(lines.map((l) => ({ quantity: Number(l.quantity), unitPrice: Number(l.unitPrice), discountPct: Number(l.discountPct), taxRate: Number(l.taxRate) })));
  const today = todayMorocco();
  const draft = i.status === "draft";
  const proforma = i.kind === "proforma";
  const credit = i.kind === "credit_note";
  const [origin] = i.originId ? await db.select({ number: schema.salesInvoice.number }).from(schema.salesInvoice).where(eq(schema.salesInvoice.id, i.originId)) : [];
  const credits = i.kind === "invoice" ? await db.select({ id: schema.salesInvoice.id, number: schema.salesInvoice.number, ttc: schema.salesInvoice.totalTtc }).from(schema.salesInvoice).where(and(eq(schema.salesInvoice.originId, id), eq(schema.salesInvoice.kind, "credit_note"))).orderBy(asc(schema.salesInvoice.id)) : [];
  const creditable = i.kind === "invoice" && (i.status === "validated" || i.status === "sent") && can(me, "invoicing", "validate") ? (await creditableLines(db as unknown as Tx, id)).filter((l) => l.left > 0) : [];

  return (
    <>
      <PageHeader
        eyebrow={i.kind !== "invoice" ? KIND_LABEL[i.kind] : PURPOSE_LABEL[i.purpose] || "Facture"}
        title={i.number ?? "Brouillon"}
        description={
          <>
            <Link href={`/crm/clients/${customer.id}`} className="hover:text-accent">
              {customer.name}
            </Link>{" "}
            {origin && (
              <>
                ·{" "}
                <Link href={`/ventes/factures/${i.originId}`} className="hover:text-accent">
                  sur {origin.number}
                </Link>{" "}
              </>
            )}
            {row.order && (
              <>
                ·{" "}
                <Link href={`/ventes/commandes/${i.orderId}`} className="hover:text-accent">
                  {row.order}
                </Link>{" "}
              </>
            )}
            · <InvoiceBadge inv={i} today={today} />
          </>
        }
        actions={
          <>
            {!draft && (
              <>
                <a href={`/api/factures/${id}/pdf`} className="btn btn-primary" target="_blank">
                  Télécharger le PDF
                </a>
                <Link href={`/ventes/factures/${id}/imprimer`} className="btn btn-ghost" target="_blank">
                  Imprimer
                </Link>
              </>
            )}
            <Link href="/ventes/factures" className="btn btn-ghost">
              Retour
            </Link>
          </>
        }
      />
      <div className="grid gap-6 xl:grid-cols-[1fr_320px]">
        <div className="flex min-w-0 flex-col gap-6">
          <dl className="card grid gap-x-8 gap-y-3 p-6 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-text-3">Date</dt>
              <dd>{formatDate(i.invoiceDate)}</dd>
            </div>
            <div>
              <dt className="text-text-3">Échéance</dt>
              <dd>{proforma || credit ? "—" : formatDate(i.dueDate)}</dd>
            </div>
            <div>
              <dt className="text-text-3">Bons de livraison</dt>
              <dd>
                {dels.length === 0
                  ? "—"
                  : dels.map((d, k) => (
                      <span key={d.id}>
                        {k > 0 && ", "}
                        <Link href={`/ventes/livraisons/${d.id}`} className="hover:text-accent">
                          {d.number}
                        </Link>
                      </span>
                    ))}
              </dd>
            </div>
            {(i.paymentTerms || i.paymentMethod) && (
              <div className="sm:col-span-3">
                <dt className="text-text-3">Conditions et mode de paiement</dt>
                <dd>{[i.paymentTerms, i.paymentMethod].filter(Boolean).join(" · ")}</dd>
              </div>
            )}
            {i.notes && (
              <div className="sm:col-span-3">
                <dt className="text-text-3">Notes</dt>
                <dd className="whitespace-pre-line">{i.notes}</dd>
              </div>
            )}
            {i.validatedAt && (
              <div className="sm:col-span-3">
                <dt className="text-text-3">Validée le {formatDateTime(i.validatedAt)}</dt>
                <dd>{i.validatedByName}</dd>
              </div>
            )}
          </dl>
          <div className="card overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Désignation</th>
                  <th className="text-right">Qté</th>
                  <th className="text-right">PU HT</th>
                  <th className="text-right">Remise</th>
                  <th className="text-right">TVA</th>
                  <th className="text-right">Total HT</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.id}>
                    <td>{l.designation}</td>
                    <td className="text-right">{Number(l.quantity)}</td>
                    <td className="text-right">{formatMad(l.unitPrice)}</td>
                    <td className="text-right">{Number(l.discountPct) ? `${Number(l.discountPct)} %` : "—"}</td>
                    <td className="text-right">{Number(l.taxRate)} %</td>
                    <td className="text-right">{formatMad(l.lineHt)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={5} className="text-right text-text-3">
                    Total HT
                  </td>
                  <td className="text-right">{formatMad(totals.ht)}</td>
                </tr>
                {totals.taxes.map((t) => (
                  <tr key={t.rate}>
                    <td colSpan={5} className="text-right text-text-3">
                      TVA {t.rate} % sur {formatMad(t.base)}
                    </td>
                    <td className="text-right">{formatMad(t.tax)}</td>
                  </tr>
                ))}
                <tr className="font-medium">
                  <td colSpan={5} className="text-right">
                    Total TTC
                  </td>
                  <td className="text-right">{formatMad(totals.ttc)}</td>
                </tr>
                {!draft && !proforma && !credit && (
                  <>
                    <tr>
                      <td colSpan={5} className="text-right text-text-3">
                        Réglé (paiements et avoirs)
                      </td>
                      <td className="text-right">{formatMad(i.paidAmount)}</td>
                    </tr>
                    <tr className="font-medium">
                      <td colSpan={5} className="text-right">
                        Reste à payer
                      </td>
                      <td className="text-right">{formatMad(Number(i.totalTtc) - Number(i.paidAmount))}</td>
                    </tr>
                  </>
                )}
              </tfoot>
            </table>
          </div>
        </div>
        <aside className="flex flex-col gap-6">
          {(i.status === "validated" || i.status === "sent") && i.kind === "invoice" && Number(i.totalTtc) - Number(i.paidAmount) > 0.004 && can(me, "payments", "create") && (
            <section className="card p-5">
              <h2 className="mb-1 font-medium">Encaissement</h2>
              <p className="mb-3 text-xs text-text-3">Reste à payer : {formatMad(Number(i.totalTtc) - Number(i.paidAmount))}.</p>
              <Link href={`/finance/encaissements/nouveau?client=${customer.id}`} className="btn btn-primary">
                Enregistrer un paiement
              </Link>
            </section>
          )}
          {credits.length > 0 && (
            <section className="card p-5">
              <h2 className="mb-3 font-medium">Avoirs</h2>
              <ul className="flex flex-col gap-2 text-sm">
                {credits.map((x) => (
                  <li key={x.id} className="flex items-center justify-between gap-2">
                    <Link href={`/ventes/factures/${x.id}`} className="font-mono hover:text-accent">
                      {x.number}
                    </Link>
                    <span>{formatMad(x.ttc)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {creditable.length > 0 && (
            <details className="card p-5">
              <summary className="cursor-pointer font-medium">Émettre un avoir</summary>
              <p className="mt-2 text-xs text-text-3">Indiquez la quantité à créditer par ligne. L&apos;avoir vient en déduction du reste à payer.</p>
              <ActionForm action={issueCreditNote.bind(null, id)} submitLabel="Émettre l'avoir" confirm="Émettre cet avoir ? Il est numéroté et ne se modifie plus." className="mt-3 flex flex-col gap-3">
                {creditable.map((l) => (
                  <Field key={l.id} name={`qty-${l.id}`} label={`${l.designation} · créditable ${l.left}`} inputMode="decimal" />
                ))}
                <Field name="reason" label="Motif de l'avoir" required maxLength={300} />
              </ActionForm>
            </details>
          )}
          {pays.length > 0 && (
            <section className="card p-5">
              <h2 className="mb-3 font-medium">Paiements reçus</h2>
              <ul className="flex flex-col gap-2 text-sm">
                {pays.map((x) => (
                  <li key={x.a.id} className="flex items-center justify-between gap-2">
                    <Link href={`/finance/encaissements/${x.pid}`} className="font-mono hover:text-accent">
                      {x.number}
                    </Link>
                    <span className={x.status === "bounced" || x.status === "cancelled" ? "text-text-3 line-through" : ""}>{formatMad(x.a.amount)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {draft && can(me, "invoicing", "edit") && (
            <section className="card p-5">
              <h2 className="mb-3 font-medium">Brouillon</h2>
              <ActionForm action={saveInvoiceDraft.bind(null, id)} submitLabel="Enregistrer" className="flex flex-col gap-3">
                <Field name="invoiceDate" label="Date" type="date" defaultValue={i.invoiceDate} max={today} required />
                <Field name="dueDate" label="Échéance" type="date" defaultValue={i.dueDate} required />
                <Field name="paymentTerms" label="Conditions de paiement" defaultValue={i.paymentTerms} maxLength={300} />
                <Field name="paymentMethod" label="Mode de paiement" defaultValue={i.paymentMethod} maxLength={100} placeholder="virement, chèque, espèces…" />
                <TextAreaField name="notes" label="Notes" rows={2} defaultValue={i.notes} maxLength={1000} />
              </ActionForm>
            </section>
          )}
          {draft && can(me, "invoicing", "validate") && (
            <section className="card p-5">
              <h2 className="mb-1 font-medium">Valider</h2>
              <p className="mb-3 text-xs text-text-3">Le numéro définitif est attribué. Ensuite le document ne se modifie plus.</p>
              <ActionForm action={validateInvoiceAction.bind(null, id)} submitLabel="Valider et numéroter" confirm="Valider ? Le numéro est définitif et la facture ne se modifie plus." className="flex flex-col gap-3">
                {null}
              </ActionForm>
            </section>
          )}
          {i.status === "validated" && i.kind === "invoice" && can(me, "invoicing", "edit") && (
            <section className="card p-5">
              <h2 className="mb-1 font-medium">Envoi au client</h2>
              <p className="mb-3 text-xs text-text-3">Imprimez ou enregistrez le PDF, envoyez-le, puis marquez la facture envoyée.</p>
              <ActionForm action={sendInvoiceAction.bind(null, id)} submitLabel="Marquer envoyée" className="flex flex-col gap-3">
                {null}
              </ActionForm>
            </section>
          )}
          {draft && can(me, "invoicing", "delete") && (
            <details className="card p-5">
              <summary className="cursor-pointer font-medium">Supprimer le brouillon</summary>
              <p className="mt-2 text-xs text-text-3">Les bons de livraison redeviennent facturables.</p>
              <ActionForm action={deleteDraftAction.bind(null, id)} submitLabel="Supprimer" confirm="Supprimer ce brouillon ?" className="mt-3 flex flex-col gap-3">
                {null}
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
