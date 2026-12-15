import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq, or } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm, Field } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { formatDate, formatDateTime } from "@/lib/format";
import { todayMorocco } from "@/lib/lots";
import { formatMoney } from "@/lib/purchase";
import { addDays, creditAlert, effectiveStatus, needsDirection, QUOTE_EDITABLE, quoteTotals, type QuoteStatus } from "@/lib/quote";
import { thresholdValue } from "@/lib/settings";
import { fmtQty } from "@/lib/stock-types";
import { orderFromQuote } from "../../commandes/actions";
import { approveQuote, cancelQuote, duplicateQuote, markQuoteSent, refuseQuote, rejectQuote, reviseQuote, revalidateQuote, submitQuote } from "../actions";
import { QuoteBadge } from "../quote-badge";

export const metadata: Metadata = { title: "Devis" };

export default async function QuotePage({ params }: PageProps<"/ventes/devis/[id]">) {
  const me = await requirePermission("sales", "view");
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const [row] = await db
    .select({ qt: schema.quote, customer: schema.customer, category: schema.customerCategory.name })
    .from(schema.quote)
    .innerJoin(schema.customer, eq(schema.customer.id, schema.quote.customerId))
    .leftJoin(schema.customerCategory, eq(schema.customerCategory.id, schema.customer.categoryId))
    .where(eq(schema.quote.id, id));
  if (!row) notFound();
  const { qt, customer } = row;
  const today = todayMorocco();
  const status = qt.status as QuoteStatus;
  const shown = effectiveStatus(status, qt.validUntil, today);
  const edit = can(me, "sales", "edit");
  const validator = can(me, "sales", "validate");
  const lines = await db
    .select({ l: schema.quoteLine, ref: schema.product.reference, unit: schema.product.unitCode })
    .from(schema.quoteLine)
    .innerJoin(schema.product, eq(schema.product.id, schema.quoteLine.productId))
    .where(eq(schema.quoteLine.quoteId, id))
    .orderBy(asc(schema.quoteLine.position));
  const totals = quoteTotals(lines.map(({ l }) => ({ quantity: Number(l.quantity), unitPrice: Number(l.unitPrice), discountPct: Number(l.discountPct), taxRate: Number(l.taxRate) })));
  const limit = await thresholdValue("max_discount", 10);
  const over = needsDirection(Number(qt.maxDiscount), limit);
  // Versions du même numéro : l'ancienne reste consultable.
  const versions = await db.select().from(schema.quote).where(eq(schema.quote.number, qt.number)).orderBy(asc(schema.quote.version));
  const latest = versions[versions.length - 1];
  const alert = creditAlert(customer.creditLimit == null ? null : Number(customer.creditLimit), 0, Number(qt.totalTtc));
  const history = await db
    .select()
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.entity, "quote"), or(...versions.map((v) => eq(schema.auditLog.entityId, String(v.id))))))
    .orderBy(desc(schema.auditLog.at))
    .limit(40);

  return (
    <>
      <PageHeader
        eyebrow="Devis"
        title={`${qt.number} · version ${qt.version}`}
        description={
          <>
            <Link href={`/crm/clients/${customer.id}`} className="hover:text-accent">
              {customer.name}
            </Link>{" "}
            ({customer.code}) · <QuoteBadge status={shown} />
          </>
        }
        actions={
          <>
            <Link href={`/ventes/devis/${id}/imprimer`} className="btn btn-ghost" target="_blank">
              Imprimer / PDF
            </Link>
            {edit && QUOTE_EDITABLE.includes(status) && (
              <Link href={`/ventes/devis/${id}/modifier`} className="btn btn-ghost">
                Modifier
              </Link>
            )}
            <Link href="/ventes/devis" className="btn btn-ghost">
              Retour
            </Link>
          </>
        }
      />
      {shown === "expired" && <p className="card mb-4 p-4 text-sm text-err">Ce devis a expiré le {formatDate(qt.validUntil)}. {validator ? "Revalidez-le avec une nouvelle date pour l'envoyer ou le transformer." : "La direction doit le revalider avant tout envoi."}</p>}
      {alert && <p className="card mb-4 p-4 text-sm text-err">Ce devis ({formatMoney(qt.totalTtc, "MAD")} TTC) dépasse le plafond de crédit du client ({formatMoney(alert.limit, "MAD")}).</p>}
      {latest.id !== qt.id && (
        <p className="card mb-4 p-4 text-sm">
          Version plus récente : <Link href={`/ventes/devis/${latest.id}`} className="text-accent">version {latest.version}</Link>.
        </p>
      )}

      <div className="grid gap-6 xl:grid-cols-[1fr_320px]">
        <div className="flex min-w-0 flex-col gap-6">
          <dl className="card grid gap-x-8 gap-y-3 p-6 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-text-3">Date du devis</dt>
              <dd>{formatDate(qt.quoteDate)}</dd>
            </div>
            <div>
              <dt className="text-text-3">Valable jusqu&apos;au</dt>
              <dd>{formatDate(qt.validUntil)}</dd>
            </div>
            <div>
              <dt className="text-text-3">Remise maximale du devis</dt>
              <dd>{Number(qt.maxDiscount)} %</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-text-3">Conditions de paiement</dt>
              <dd>{qt.paymentTerms || "—"}</dd>
            </div>
            <div>
              <dt className="text-text-3">Conditions de livraison</dt>
              <dd>{qt.deliveryTerms || "—"}</dd>
            </div>
            {qt.notes && (
              <div className="sm:col-span-3">
                <dt className="text-text-3">Notes</dt>
                <dd className="whitespace-pre-line">{qt.notes}</dd>
              </div>
            )}
            {qt.closeReason && (
              <div className="sm:col-span-3">
                <dt className="text-text-3">Clôture{qt.decidedAt ? ` le ${formatDateTime(qt.decidedAt)}` : ""}</dt>
                <dd>{qt.closeReason}</dd>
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
                  <th className="text-right">Prix unitaire HT</th>
                  <th className="text-right">Remise</th>
                  <th className="text-right">TVA</th>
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
                    <td className="whitespace-nowrap text-right">{formatMoney(l.unitPrice, "MAD")}</td>
                    <td className="text-right text-text-2">{Number(l.discountPct) ? `${Number(l.discountPct)} %` : "—"}</td>
                    <td className="text-right text-text-2">{Number(l.taxRate)} %</td>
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

          {versions.length > 1 && (
            <section>
              <p className="eyebrow mb-3">Versions</p>
              <ul className="card divide-y divide-line">
                {versions.map((v) => (
                  <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
                    <Link href={`/ventes/devis/${v.id}`} className={`font-mono ${v.id === qt.id ? "text-accent" : "hover:text-accent"}`}>
                      Version {v.version}
                    </Link>
                    <span className="text-text-2">
                      {formatDate(v.quoteDate)} · {formatMoney(v.totalTtc, "MAD")}
                    </span>
                    <QuoteBadge status={effectiveStatus(v.status, v.validUntil, today)} />
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        <aside className="flex flex-col gap-6">
          {status === "draft" && edit && (
            <section className="card p-5">
              <h2 className="mb-1 font-medium">Valider le devis</h2>
              <p className="mb-3 text-xs text-text-3">
                {over && !validator ? `Remise de ${Number(qt.maxDiscount)} %, au-delà du maximum de ${limit} % : le devis partira en validation à la direction.` : "Le devis sera validé et pourra être envoyé au client."}
              </p>
              <ActionForm action={submitQuote.bind(null, id)} submitLabel={over && !validator ? "Soumettre à la direction" : "Valider"}>
                {null}
              </ActionForm>
            </section>
          )}
          {status === "pending" && validator && (
            <section className="card p-5">
              <h2 className="mb-1 font-medium">Validation de la direction</h2>
              <p className="mb-3 text-xs text-text-3">Remise de {Number(qt.maxDiscount)} %, au-delà du maximum de {limit} %.</p>
              <ActionForm action={approveQuote.bind(null, id)} submitLabel="Valider le devis">
                {null}
              </ActionForm>
              <details className="mt-4">
                <summary className="cursor-pointer text-sm">Refuser</summary>
                <ActionForm action={rejectQuote.bind(null, id)} submitLabel="Renvoyer en brouillon" className="mt-3 flex flex-col gap-3">
                  <Field name="why" label="Raison" required />
                </ActionForm>
              </details>
            </section>
          )}
          {status === "pending" && !validator && <p className="card p-5 text-sm text-text-2">En attente de la validation de la direction.</p>}
          {status === "approved" && edit && shown !== "expired" && (
            <section className="card p-5">
              <h2 className="mb-1 font-medium">Envoi au client</h2>
              <p className="mb-3 text-xs text-text-3">Imprimez ou enregistrez le devis en PDF, envoyez-le, puis marquez-le envoyé.</p>
              <ActionForm action={markQuoteSent.bind(null, id)} submitLabel="Marquer envoyé">
                {null}
              </ActionForm>
            </section>
          )}
          {(status === "approved" || status === "sent") && shown !== "expired" && can(me, "sales", "create") && (
            <section className="card p-5">
              <h2 className="mb-1 font-medium">Transformer en commande</h2>
              <p className="mb-3 text-xs text-text-3">Crée une commande brouillon avec les mêmes lignes ; le devis passe à « Accepté ».</p>
              <ActionForm action={orderFromQuote.bind(null, id)} submitLabel="Transformer en commande">
                {null}
              </ActionForm>
            </section>
          )}
          {(status === "approved" || status === "sent") && validator && (
            <details className="card p-5" open={shown === "expired"}>
              <summary className="cursor-pointer font-medium">Revalider (nouvelle date)</summary>
              <ActionForm action={revalidateQuote.bind(null, id)} submitLabel="Revalider" className="mt-3 flex flex-col gap-3">
                <Field name="validUntil" label="Valable jusqu'au" type="date" defaultValue={addDays(today, 30)} required />
              </ActionForm>
            </details>
          )}
          {["approved", "sent", "refused"].includes(status) && edit && latest.id === qt.id && (
            <section className="card p-5">
              <h2 className="mb-1 font-medium">Nouvelle version</h2>
              <p className="mb-3 text-xs text-text-3">Même numéro, version suivante en brouillon. Cette version est conservée.</p>
              <ActionForm action={reviseQuote.bind(null, id)} submitLabel="Créer la version suivante">
                {null}
              </ActionForm>
            </section>
          )}
          {status === "sent" && edit && (
            <details className="card p-5">
              <summary className="cursor-pointer font-medium">Le client refuse</summary>
              <ActionForm action={refuseQuote.bind(null, id)} submitLabel="Enregistrer le refus" className="mt-3 flex flex-col gap-3">
                <Field name="why" label="Raison" required />
              </ActionForm>
            </details>
          )}
          {can(me, "sales", "create") && (
            <section className="card p-5">
              <h2 className="mb-1 font-medium">Dupliquer</h2>
              <p className="mb-3 text-xs text-text-3">Nouveau devis, nouveau numéro, mêmes lignes.</p>
              <ActionForm action={duplicateQuote.bind(null, id)} submitLabel="Dupliquer">
                {null}
              </ActionForm>
            </section>
          )}
          {["draft", "pending", "approved", "sent"].includes(status) && edit && (
            <details className="card p-5">
              <summary className="cursor-pointer font-medium">Annuler le devis</summary>
              <ActionForm action={cancelQuote.bind(null, id)} submitLabel="Annuler le devis" confirm="Annuler ce devis ? Son numéro reste au registre." className="mt-3 flex flex-col gap-3">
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
