import type { Metadata } from "next";
import Link from "next/link";
import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm, Field, SelectField } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { formatDateTime } from "@/lib/format";
import { lotState, todayMorocco, unsellableReason } from "@/lib/lots";
import { expiryAlertDays } from "@/lib/settings";
import { fmtQty } from "@/lib/stock-types";
import { createMovement } from "../actions";
import { ExpiryText, LotBadge } from "../lots/lot-badge";

export const metadata: Metadata = { title: "Quarantaine" };

export default async function QuarantinePage() {
  const me = await requirePermission("stock", "view");
  const act = can(me, "stock", "create");
  const validator = can(me, "stock", "validate");
  const today = todayMorocco();
  const alertDays = await expiryAlertDays();

  const warehouses = await db.select().from(schema.warehouse).where(eq(schema.warehouse.active, true)).orderBy(asc(schema.warehouse.name));
  const qCodes = warehouses.filter((w) => w.quarantine).map((w) => w.code);
  const saleWh = warehouses.filter((w) => !w.quarantine).map((w) => ({ value: w.code, label: w.name }));

  const rows = qCodes.length
    ? await db
        .select({
          id: schema.stockBalance.id,
          warehouse: schema.stockBalance.warehouse,
          warehouseName: schema.warehouse.name,
          location: schema.stockBalance.location,
          qty: schema.stockBalance.qty,
          productId: schema.product.id,
          ref: schema.product.reference,
          designation: schema.product.designation,
          unit: schema.product.unitCode,
          lotId: schema.stockLot.id,
          lot: schema.stockLot.number,
          blocked: schema.stockLot.blocked,
          blockReason: schema.stockLot.blockReason,
          expiryDate: schema.stockLot.expiryDate,
        })
        .from(schema.stockBalance)
        .innerJoin(schema.warehouse, eq(schema.warehouse.code, schema.stockBalance.warehouse))
        .innerJoin(schema.product, eq(schema.product.id, schema.stockBalance.productId))
        .leftJoin(schema.stockLot, eq(schema.stockLot.id, schema.stockBalance.lotId))
        .where(and(inArray(schema.stockBalance.warehouse, qCodes), ne(schema.stockBalance.qty, "0")))
        .orderBy(asc(schema.product.reference))
    : [];

  // Dernière mise en Quarantaine de chaque produit : pourquoi il est là.
  const entries = rows.length
    ? await db
        .select({
          productId: schema.stockMovement.productId,
          lotId: schema.stockMovement.lotId,
          at: schema.stockMovement.at,
          reason: schema.stockMovement.reason,
          number: schema.stockMovement.number,
          id: schema.stockMovement.id,
        })
        .from(schema.stockMovement)
        .where(and(inArray(schema.stockMovement.toWarehouse, qCodes), eq(schema.stockMovement.status, "validated")))
        .orderBy(desc(schema.stockMovement.id))
        .limit(500)
    : [];
  const lastEntry = (productId: string, lotId: number | null) => entries.find((e) => e.productId === productId && e.lotId === lotId);

  return (
    <>
      <PageHeader
        eyebrow="Stock"
        title="Quarantaine"
        description="Retours clients et produits non conformes. Ce stock n'est jamais disponible à la vente tant qu'un responsable ne l'a pas libéré ou mis au rebut."
        actions={
          act && (
            <Link href="/stock/mouvements/nouveau?type=quarantine_in" className="btn btn-primary">
              Mettre en Quarantaine
            </Link>
          )
        }
      />
      {!validator && act && (
        <p className="mb-4 rounded-lg bg-accent-soft p-3 text-sm">Vos libérations et mises au rebut seront envoyées pour validation à un responsable stock ou à la direction.</p>
      )}

      {rows.length === 0 && <div className="card p-6 text-sm text-text-3">Rien en Quarantaine.</div>}

      <div className="flex flex-col gap-4">
        {rows.map((r) => {
          const e = lastEntry(r.productId, r.lotId);
          const why = r.lot ? unsellableReason({ number: r.lot, blocked: Boolean(r.blocked), blockReason: r.blockReason ?? "", expiryDate: r.expiryDate }, today) : null;
          const hidden = (type: string) => (
            <>
              <input type="hidden" name="type" value={type} />
              <input type="hidden" name="productId" value={r.productId} />
              <input type="hidden" name="fromWarehouse" value={r.warehouse} />
              <input type="hidden" name="source" value={`${r.location}|${r.lotId ?? ""}`} />
            </>
          );
          return (
            <section key={r.id} className="card p-5">
              <div className="flex flex-wrap items-start gap-x-6 gap-y-2">
                <div className="min-w-60 flex-1">
                  <Link href={`/stock/produit/${r.productId}`} className="font-medium hover:text-accent">
                    {r.ref} – {r.designation}
                  </Link>
                  <p className="text-sm text-text-2">
                    {fmtQty(r.qty)} {r.unit} · {r.warehouseName}
                    {r.location && ` · ${r.location}`}
                  </p>
                  {e && (
                    <p className="mt-1 text-xs text-text-3">
                      Entré le {formatDateTime(e.at)} (
                      <Link href={`/stock/mouvements/${e.id}`} className="hover:text-accent">
                        {e.number}
                      </Link>
                      ){e.reason && ` : ${e.reason}`}
                    </p>
                  )}
                </div>
                {r.lot && (
                  <div className="text-sm">
                    <Link href={`/stock/lots/${r.lotId}`} className="font-mono hover:text-accent">
                      {r.lot}
                    </Link>{" "}
                    <LotBadge state={lotState({ blocked: Boolean(r.blocked), expiryDate: r.expiryDate }, today, alertDays)} />
                    <div className="mt-1">
                      <ExpiryText expiry={r.expiryDate} today={today} />
                    </div>
                  </div>
                )}
              </div>

              {act && (
                <div className="mt-4 grid gap-4 border-t border-line pt-4 lg:grid-cols-2">
                  <details className="rounded-lg bg-surface-2 p-4">
                    <summary className="cursor-pointer text-sm font-medium">Libérer vers un dépôt de vente</summary>
                    {why ? (
                      <p className="mt-3 text-sm text-err">{why} Il ne peut pas être libéré : mettez-le au rebut.</p>
                    ) : (
                      <ActionForm action={createMovement} submitLabel="Libérer" className="mt-3 grid items-end gap-3 sm:grid-cols-2">
                        {hidden("quarantine_release")}
                        <Field name="quantity" label="Quantité" defaultValue={String(Number(r.qty))} inputMode="decimal" required />
                        <SelectField name="toWarehouse" label="Vers" options={saleWh} defaultValue="PRINC" />
                        <Field name="toLocation" label="Emplacement" />
                        <Field name="reason" label="Motif (contrôle effectué)" required placeholder="ex. contrôle conforme" />
                      </ActionForm>
                    )}
                  </details>
                  <details className="rounded-lg bg-surface-2 p-4">
                    <summary className="cursor-pointer text-sm font-medium">Mettre au rebut</summary>
                    <ActionForm
                      action={createMovement}
                      submitLabel="Mettre au rebut"
                      className="mt-3 grid items-end gap-3 sm:grid-cols-2"
                      confirm="Sortir définitivement ces produits du stock ?"
                    >
                      {hidden("scrap")}
                      <Field name="quantity" label="Quantité" defaultValue={String(Number(r.qty))} inputMode="decimal" required />
                      <Field name="reason" label="Motif" required placeholder="ex. emballage stérile endommagé" />
                      <Field name="docRef" label="Document associé" placeholder="ex. PV de destruction n°…" />
                    </ActionForm>
                  </details>
                </div>
              )}
            </section>
          );
        })}
      </div>
    </>
  );
}
