import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm, Field } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { RETURN_STATUS, type ReturnStatus } from "@/lib/customer-return";
import { formatDate, formatDateTime } from "@/lib/format";
import { fmtQty } from "@/lib/stock-types";
import { creditFromReturn } from "../../factures/actions";
import { cancelReturnAction, decideReturnAction } from "../actions";

export const metadata: Metadata = { title: "Retour client" };

export default async function ReturnPage({ params }: PageProps<"/ventes/retours/[id]">) {
  const me = await requirePermission("sales", "view");
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const [row] = await db
    .select({ r: schema.customerReturn, bl: schema.delivery.number, customer: schema.customer })
    .from(schema.customerReturn)
    .innerJoin(schema.delivery, eq(schema.delivery.id, schema.customerReturn.deliveryId))
    .innerJoin(schema.customer, eq(schema.customer.id, schema.customerReturn.customerId))
    .where(eq(schema.customerReturn.id, id));
  if (!row) notFound();
  const { r, customer } = row;
  const status = r.status as ReturnStatus;
  const lines = await db
    .select({ l: schema.customerReturnLine, ref: schema.product.reference, designation: schema.product.designation, unit: schema.product.unitCode, lot: schema.stockLot.number, mv: schema.stockMovement.number })
    .from(schema.customerReturnLine)
    .innerJoin(schema.product, eq(schema.product.id, schema.customerReturnLine.productId))
    .leftJoin(schema.stockLot, eq(schema.stockLot.id, schema.customerReturnLine.lotId))
    .leftJoin(schema.stockMovement, eq(schema.stockMovement.id, schema.customerReturnLine.movementId))
    .where(eq(schema.customerReturnLine.returnId, id))
    .orderBy(asc(schema.customerReturnLine.id));
  const [credit] = await db.select({ id: schema.salesInvoice.id, number: schema.salesInvoice.number }).from(schema.salesInvoice).where(and(eq(schema.salesInvoice.returnId, id), eq(schema.salesInvoice.kind, "credit_note")));
  const history = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.entity, "customer_return"), eq(schema.auditLog.entityId, String(id)))).orderBy(desc(schema.auditLog.at)).limit(30);

  return (
    <>
      <PageHeader
        eyebrow="Retour client"
        title={r.number}
        description={
          <>
            <Link href={`/ventes/livraisons/${r.deliveryId}`} className="hover:text-accent">
              {row.bl}
            </Link>{" "}
            ·{" "}
            <Link href={`/crm/clients/${customer.id}`} className="hover:text-accent">
              {customer.name}
            </Link>{" "}
            · <span className={`badge ${RETURN_STATUS[status].tone}`}>{RETURN_STATUS[status].label}</span>
          </>
        }
        actions={
          <Link href="/ventes/retours" className="btn btn-ghost">
            Retour
          </Link>
        }
      />
      <div className="grid gap-6 xl:grid-cols-[1fr_320px]">
        <div className="flex min-w-0 flex-col gap-6">
          <dl className="card grid gap-x-8 gap-y-3 p-6 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-text-3">Date du retour</dt>
              <dd>{formatDate(r.returnDate)}</dd>
            </div>
            <div>
              <dt className="text-text-3">Enregistré par</dt>
              <dd>{r.createdByName}</dd>
            </div>
            <div>
              <dt className="text-text-3">Motif</dt>
              <dd>{r.reason}</dd>
            </div>
            {r.notes && (
              <div className="sm:col-span-3">
                <dt className="text-text-3">Notes</dt>
                <dd className="whitespace-pre-line">{r.notes}</dd>
              </div>
            )}
            {r.decidedAt && (
              <div className="sm:col-span-3">
                <dt className="text-text-3">
                  {status === "cancelled" ? "Annulé" : "Décision"} le {formatDateTime(r.decidedAt)} par {r.decidedByName}
                </dt>
                <dd>{r.decisionNote || "—"}</dd>
              </div>
            )}
          </dl>
          <div className="card overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Produit</th>
                  <th>Lot ou série</th>
                  <th className="text-right">Quantité</th>
                  <th>Mouvement</th>
                </tr>
              </thead>
              <tbody>
                {lines.map(({ l, ref, designation, unit, lot, mv }) => (
                  <tr key={l.id}>
                    <td>
                      <span className="font-mono text-sm">{ref}</span>
                      <span className="block text-xs text-text-3">{designation}</span>
                    </td>
                    <td>{lot ?? "—"}</td>
                    <td className="text-right">
                      {fmtQty(Number(l.quantity))} {unit}
                    </td>
                    <td className="font-mono text-xs text-text-3">{mv}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {status === "accepted" && credit && (
            <p className="card p-4 text-sm text-text-2">
              Avoir émis :{" "}
              <Link href={`/ventes/factures/${credit.id}`} className="font-mono text-accent">
                {credit.number}
              </Link>
              . Les produits restent en Quarantaine : libérez-les, remettez-les en vente ou mettez-les au rebut depuis la page Quarantaine.
            </p>
          )}
          {status === "accepted" && !credit && <p className="card p-4 text-sm text-text-2">Émettez l&apos;avoir depuis le panneau à droite (si le bon est facturé). Les produits restent en Quarantaine : libérez-les, remettez-les en vente ou mettez-les au rebut depuis la page Quarantaine.</p>}
        </div>
        <aside className="flex flex-col gap-6">
          {status === "accepted" && !credit && can(me, "invoicing", "validate") && (
            <section className="card p-5">
              <h2 className="mb-1 font-medium">Avoir</h2>
              <p className="mb-3 text-xs text-text-3">Crédite, sur la facture du bon d&apos;origine, les quantités retournées.</p>
              <ActionForm action={creditFromReturn.bind(null, id)} submitLabel="Émettre l'avoir" confirm="Émettre l'avoir de ce retour ?" className="flex flex-col gap-3">
                {null}
              </ActionForm>
            </section>
          )}
          {status === "received" && can(me, "sales", "validate") && (
            <section className="card p-5">
              <h2 className="mb-1 font-medium">Décision de la direction</h2>
              <p className="mb-3 text-xs text-text-3">Accepté : un avoir sera à émettre. Refusé : le motif est conservé.</p>
              <ActionForm action={decideReturnAction.bind(null, id, true)} submitLabel="Accepter le retour" className="mb-4 flex flex-col gap-3">
                <Field name="note" label="Note (facultative)" />
              </ActionForm>
              <details>
                <summary className="cursor-pointer text-sm">Refuser le retour</summary>
                <ActionForm action={decideReturnAction.bind(null, id, false)} submitLabel="Refuser" className="mt-3 flex flex-col gap-3">
                  <Field name="note" label="Raison du refus" required />
                </ActionForm>
              </details>
            </section>
          )}
          {status === "received" && can(me, "sales", "edit") && (
            <details className="card p-5">
              <summary className="cursor-pointer font-medium">Annuler le retour</summary>
              <p className="mt-2 text-xs text-text-3">Pour une erreur de saisie : le stock quitte la Quarantaine par contre-mouvement.</p>
              <ActionForm action={cancelReturnAction.bind(null, id)} submitLabel="Annuler le retour" confirm="Annuler ce retour ?" className="mt-3 flex flex-col gap-3">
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
