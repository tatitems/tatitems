import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { aliasedTable, and, asc, desc, eq, ne } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm, Field, SelectField } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { formatDateTime } from "@/lib/format";
import { lotState, todayMorocco } from "@/lib/lots";
import { expiryAlertDays } from "@/lib/settings";
import { fmtQty, typeLabel } from "@/lib/stock-types";
import { StatusBadge } from "../../status-badge";
import { setLotBlocked, updateLot } from "../actions";
import { ExpiryText, LotBadge } from "../lot-badge";

export const metadata: Metadata = { title: "Lot" };

const fromWh = aliasedTable(schema.warehouse, "from_wh");
const toWh = aliasedTable(schema.warehouse, "to_wh");

export default async function LotPage({ params }: PageProps<"/stock/lots/[id]">) {
  const me = await requirePermission("stock", "view");
  const { id: raw } = await params;
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id <= 0) notFound();
  const [lot] = await db.select().from(schema.stockLot).where(eq(schema.stockLot.id, id));
  if (!lot) notFound();
  const [p] = await db.select().from(schema.product).where(eq(schema.product.id, lot.productId));
  const [sup] = lot.supplierId ? await db.select().from(schema.supplier).where(eq(schema.supplier.id, lot.supplierId)) : [];
  const suppliers = await db.select({ id: schema.supplier.id, code: schema.supplier.code, name: schema.supplier.tradeName }).from(schema.supplier).orderBy(asc(schema.supplier.tradeName));
  const today = todayMorocco();
  const state = lotState(lot, today, await expiryAlertDays());
  const validator = can(me, "stock", "validate");

  const where = await db
    .select({ warehouse: schema.warehouse.name, quarantine: schema.warehouse.quarantine, location: schema.stockBalance.location, qty: schema.stockBalance.qty })
    .from(schema.stockBalance)
    .innerJoin(schema.warehouse, eq(schema.warehouse.code, schema.stockBalance.warehouse))
    .where(and(eq(schema.stockBalance.lotId, id), ne(schema.stockBalance.qty, "0")))
    .orderBy(asc(schema.warehouse.name));

  // Traçabilité : tout le parcours du lot, de l'entrée aux sorties.
  const path = await db
    .select({
      id: schema.stockMovement.id,
      number: schema.stockMovement.number,
      type: schema.stockMovement.type,
      status: schema.stockMovement.status,
      at: schema.stockMovement.at,
      quantity: schema.stockMovement.quantity,
      from: fromWh.name,
      to: toWh.name,
      docRef: schema.stockMovement.docRef,
      reason: schema.stockMovement.reason,
      by: schema.stockMovement.createdByName,
    })
    .from(schema.stockMovement)
    .leftJoin(fromWh, eq(fromWh.code, schema.stockMovement.fromWarehouse))
    .leftJoin(toWh, eq(toWh.code, schema.stockMovement.toWarehouse))
    .where(eq(schema.stockMovement.lotId, id))
    .orderBy(desc(schema.stockMovement.id));
  const deliveries = path.filter((m) => m.type === "delivery" && m.status === "validated");

  const history = await db
    .select()
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.entity, "stock_lot"), eq(schema.auditLog.entityId, String(id))))
    .orderBy(desc(schema.auditLog.at))
    .limit(20);

  return (
    <>
      <PageHeader
        eyebrow={`${lot.kind === "serial" ? "Numéro de série" : "Lot"} · ${p.reference}`}
        title={lot.number}
        description={
          <>
            {p.designation} · <LotBadge state={state} />
            {lot.blocked && lot.blockReason && <> · {lot.blockReason}</>}
          </>
        }
        actions={
          <Link href="/stock/lots" className="btn btn-ghost">
            Retour
          </Link>
        }
      />

      <div className="grid gap-6 xl:grid-cols-[1fr_360px]">
        <div className="flex flex-col gap-6">
          <section className="card p-6">
            <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[180px_1fr]">
              <dt className="text-text-3">Produit</dt>
              <dd>
                <Link href={`/stock/produit/${p.id}`} className="hover:text-accent">
                  {p.reference} – {p.designation}
                </Link>
              </dd>
              <dt className="text-text-3">Expiration</dt>
              <dd>
                <ExpiryText expiry={lot.expiryDate} today={today} />
              </dd>
              <dt className="text-text-3">Fabrication</dt>
              <dd>{lot.mfgDate ?? "—"}</dd>
              <dt className="text-text-3">Réception</dt>
              <dd>{lot.receivedDate ?? "—"}</dd>
              <dt className="text-text-3">Fournisseur d&apos;origine</dt>
              <dd>
                {sup ? (
                  <Link href={`/achats/fournisseurs/${sup.id}`} className="hover:text-accent">
                    {sup.code} – {sup.tradeName}
                  </Link>
                ) : (
                  "—"
                )}
              </dd>
              <dt className="text-text-3">Où se trouve-t-il</dt>
              <dd>
                {where.length === 0
                  ? "Plus en stock"
                  : where.map((w, i) => (
                      <span key={i} className="block">
                        {fmtQty(w.qty)} · {w.warehouse}
                        {w.location && ` · ${w.location}`}
                        {w.quarantine && <span className="badge ml-2">Non vendable</span>}
                      </span>
                    ))}
              </dd>
            </dl>
          </section>

          <section>
            <p className="eyebrow mb-3">Clients ayant reçu ce lot</p>
            <div className="card p-5 text-sm">
              {deliveries.length === 0 ? (
                <p className="text-text-3">
                  Aucune livraison client. Les livraisons (module Ventes, phase 4) apparaîtront ici avec le client, la date et le bon de livraison : c&apos;est la
                  liste à utiliser en cas de rappel ou d&apos;alerte de matériovigilance.
                </p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {deliveries.map((d) => (
                    <li key={d.id}>
                      {formatDateTime(d.at)} · {fmtQty(d.quantity)} · {d.docRef}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>

          <section>
            <p className="eyebrow mb-3">Parcours du lot</p>
            <div className="card overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th>N°</th>
                    <th>Date</th>
                    <th>Type</th>
                    <th className="text-right">Quantité</th>
                    <th>De</th>
                    <th>Vers</th>
                    <th>Document / motif</th>
                    <th>Statut</th>
                  </tr>
                </thead>
                <tbody>
                  {path.map((m) => (
                    <tr key={m.id}>
                      <td className="whitespace-nowrap font-mono text-sm">
                        <Link href={`/stock/mouvements/${m.id}`} className="hover:text-accent">
                          {m.number}
                        </Link>
                      </td>
                      <td className="whitespace-nowrap text-text-2">{formatDateTime(m.at)}</td>
                      <td>{typeLabel(m.type)}</td>
                      <td className="text-right">{fmtQty(m.quantity)}</td>
                      <td className="text-text-2">{m.from ?? "—"}</td>
                      <td className="text-text-2">{m.to ?? "—"}</td>
                      <td className="text-text-2">{[m.docRef, m.reason].filter(Boolean).join(" · ") || "—"}</td>
                      <td>
                        <StatusBadge status={m.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        <aside className="flex flex-col gap-6">
          {validator && (
            <section className="card p-5">
              <h2 className="mb-1 font-medium">{lot.blocked ? "Débloquer le lot" : "Bloquer le lot"}</h2>
              <p className="mb-3 text-xs text-text-3">
                {lot.blocked
                  ? "Le lot redeviendra vendable (s'il n'est pas expiré)."
                  : "Rappel fabricant ou alerte : le lot ne pourra plus être vendu, livré ni libéré de Quarantaine."}
              </p>
              <ActionForm
                action={setLotBlocked.bind(null, id, !lot.blocked)}
                submitLabel={lot.blocked ? "Débloquer" : "Bloquer"}
                confirm={lot.blocked ? "Débloquer ce lot ?" : "Bloquer ce lot ?"}
              >
                <Field name="reason" label={lot.blocked ? "Motif du déblocage" : "Motif du blocage"} required={!lot.blocked} placeholder="ex. rappel fabricant n°…" />
              </ActionForm>
            </section>
          )}

          {validator && (
            <section className="card p-5">
              <h2 className="mb-3 font-medium">Corriger les informations</h2>
              <ActionForm action={updateLot.bind(null, id)}>
                <Field name="expiryDate" label="Date d'expiration" type="date" defaultValue={lot.expiryDate ?? ""} required={p.expiryManaged} />
                <Field name="mfgDate" label="Date de fabrication" type="date" defaultValue={lot.mfgDate ?? ""} />
                <SelectField
                  name="supplierId"
                  label="Fournisseur d'origine"
                  options={suppliers.map((x) => ({ value: x.id, label: `${x.code} – ${x.name}` }))}
                  empty="— Inconnu —"
                  defaultValue={lot.supplierId ?? ""}
                />
              </ActionForm>
            </section>
          )}

          <section className="card p-5">
            <h2 className="mb-3 font-medium">Historique du lot</h2>
            {history.length === 0 && <p className="text-sm text-text-3">Aucune modification.</p>}
            <ul className="flex flex-col gap-2 text-sm">
              {history.map((h) => (
                <li key={h.id}>
                  <span className="text-text-2">{formatDateTime(h.at)}</span> · {h.summary}
                  <span className="block text-xs text-text-3">{h.userName}</span>
                </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>
    </>
  );
}
