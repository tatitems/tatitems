import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq } from "drizzle-orm";
import { db, schema, type Tx } from "@/db";
import { ActionForm, Field } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { openInvoices } from "@/lib/customer-payment";
import { formatDate, formatDateTime } from "@/lib/format";
import { PAY_METHOD, PAY_STATUS, counts, nextStatuses, type PayMethod, type PayStatus } from "@/lib/payment-rules";
import { formatMad } from "@/lib/pricing";
import { allocateAction, cancelPaymentAction, moveStatusAction } from "../actions";

export const metadata: Metadata = { title: "Paiement client" };

export default async function PaymentPage({ params }: PageProps<"/finance/encaissements/[id]">) {
  const me = await requirePermission("payments", "view");
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const [row] = await db
    .select({ p: schema.customerPayment, customer: schema.customer, account: schema.paymentAccount.name })
    .from(schema.customerPayment)
    .innerJoin(schema.customer, eq(schema.customer.id, schema.customerPayment.customerId))
    .innerJoin(schema.paymentAccount, eq(schema.paymentAccount.id, schema.customerPayment.accountId))
    .where(eq(schema.customerPayment.id, id));
  if (!row) notFound();
  const { p, customer } = row;
  const status = p.status as PayStatus;
  const alloc = await db
    .select({ a: schema.paymentAllocation, number: schema.salesInvoice.number })
    .from(schema.paymentAllocation)
    .innerJoin(schema.salesInvoice, eq(schema.salesInvoice.id, schema.paymentAllocation.invoiceId))
    .where(eq(schema.paymentAllocation.paymentId, id))
    .orderBy(asc(schema.paymentAllocation.id));
  const used = alloc.reduce((s, x) => s + Number(x.a.amount), 0);
  const free = Math.round((Number(p.amount) - used) * 100) / 100;
  const open = free > 0 && counts(status) && can(me, "payments", "edit") ? await openInvoices(db as unknown as Tx, customer.id) : [];
  const history = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.entity, "customer_payment"), eq(schema.auditLog.entityId, String(id)))).orderBy(desc(schema.auditLog.at)).limit(30);
  const moves = nextStatuses(status);

  return (
    <>
      <PageHeader
        eyebrow="Paiement client"
        title={p.number}
        description={
          <>
            <Link href={`/crm/clients/${customer.id}`} className="hover:text-accent">
              {customer.name}
            </Link>{" "}
            · <span className={`badge ${PAY_STATUS[status].tone}`}>{PAY_STATUS[status].label}</span>
          </>
        }
        actions={
          <Link href="/finance/encaissements" className="btn btn-ghost">
            Retour
          </Link>
        }
      />
      <div className="grid gap-6 xl:grid-cols-[1fr_320px]">
        <div className="flex min-w-0 flex-col gap-6">
          <dl className="card grid gap-x-8 gap-y-3 p-6 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-text-3">Montant</dt>
              <dd className="text-base font-medium">{formatMad(p.amount)}</dd>
            </div>
            <div>
              <dt className="text-text-3">Moyen</dt>
              <dd>{PAY_METHOD[p.method as PayMethod] ?? p.method}</dd>
            </div>
            <div>
              <dt className="text-text-3">Compte</dt>
              <dd>{row.account}</dd>
            </div>
            <div>
              <dt className="text-text-3">Date</dt>
              <dd>{formatDate(p.paymentDate)}</dd>
            </div>
            <div>
              <dt className="text-text-3">Référence</dt>
              <dd>{p.reference || "—"}</dd>
            </div>
            <div>
              <dt className="text-text-3">Enregistré par</dt>
              <dd>{p.createdByName}</dd>
            </div>
            {p.notes && (
              <div className="sm:col-span-3">
                <dt className="text-text-3">Notes</dt>
                <dd className="whitespace-pre-line">{p.notes}</dd>
              </div>
            )}
            {p.cancelReason && (
              <div className="sm:col-span-3">
                <dt className="text-text-3">Raison de l&apos;annulation</dt>
                <dd>{p.cancelReason}</dd>
              </div>
            )}
          </dl>
          <div className="card overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Facture réglée</th>
                  <th className="text-right">Part</th>
                </tr>
              </thead>
              <tbody>
                {alloc.length === 0 && (
                  <tr>
                    <td colSpan={2} className="text-text-3">
                      Aucune facture : tout le montant est une avance.
                    </td>
                  </tr>
                )}
                {alloc.map(({ a, number }) => (
                  <tr key={a.id}>
                    <td className="font-mono text-sm">
                      <Link href={`/ventes/factures/${a.invoiceId}`} className="hover:text-accent">
                        {number}
                      </Link>
                    </td>
                    <td className="text-right">{formatMad(a.amount)}</td>
                  </tr>
                ))}
              </tbody>
              {free > 0 && (
                <tfoot>
                  <tr className="font-medium">
                    <td>Avance non répartie</td>
                    <td className="text-right">{formatMad(free)}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
        <aside className="flex flex-col gap-6">
          {moves.length > 0 && can(me, "payments", "edit") && (
            <section className="card p-5">
              <h2 className="mb-3 font-medium">Suivi bancaire</h2>
              <div className="flex flex-col gap-3">
                {moves.map((to) => (
                  <ActionForm key={to} action={moveStatusAction.bind(null, id, to)} submitLabel={to === "deposited" ? "Remis en banque" : to === "cashed" ? "Encaissé" : "Impayé"} confirm={to === "bounced" ? "Marquer impayé ? La créance se rouvre." : undefined} className="flex flex-col gap-3">
                    {null}
                  </ActionForm>
                ))}
              </div>
            </section>
          )}
          {free > 0 && open.length > 0 && (
            <section className="card p-5">
              <h2 className="mb-1 font-medium">Affecter l&apos;avance</h2>
              <p className="mb-3 text-xs text-text-3">Disponible : {formatMad(free)}.</p>
              <ActionForm action={allocateAction.bind(null, id)} submitLabel="Enregistrer la répartition" className="flex flex-col gap-3">
                {open.map((i) => (
                  <Field key={i.id} name={`part-${i.id}`} label={`${i.number} · reste ${formatMad(i.left)}`} inputMode="decimal" />
                ))}
              </ActionForm>
            </section>
          )}
          {status !== "cancelled" && status !== "deposited" && can(me, "payments", "edit") && (
            <details className="card p-5">
              <summary className="cursor-pointer font-medium">Annuler le paiement</summary>
              <p className="mt-2 text-xs text-text-3">Les factures réglées redeviennent à payer.</p>
              <ActionForm action={cancelPaymentAction.bind(null, id)} submitLabel="Annuler le paiement" confirm="Annuler ce paiement ?" className="mt-3 flex flex-col gap-3">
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
