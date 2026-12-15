import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq, notInArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm, Field, SelectField } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { formatDate, formatDateTime } from "@/lib/format";
import { allocationPreview } from "@/lib/landed-cost";
import { COST_CATEGORIES, IMPORT_STATUS, METHOD_LABELS } from "@/lib/landed-cost-types";
import { todayMorocco } from "@/lib/lots";
import { formatMoney } from "@/lib/purchase";
import { fmtQty } from "@/lib/stock-types";
import { NoCosts } from "../../commandes/no-costs";
import { PoBadge } from "../../commandes/po-badge";
import { addCost, attachOrder, closeFileAction, detachOrder, removeCost, reopenFileAction, updateImportFile } from "../actions";
import { HeadFields } from "../head-fields";

export const metadata: Metadata = { title: "Dossier d'import" };

export default async function ImportFilePage({ params }: PageProps<"/achats/imports/[id]">) {
  const me = await requirePermission("purchases", "view");
  if (!me.permissions.has("special:costs")) return <NoCosts />;
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const [exists] = await db.select({ id: schema.importFile.id }).from(schema.importFile).where(eq(schema.importFile.id, id));
  if (!exists) notFound();
  const pv = await db.transaction((tx) => allocationPreview(tx, id));
  const { file } = pv;
  const open = file.status === "open";
  const edit = open && can(me, "purchases", "edit");
  const frozen = open
    ? []
    : await db
        .select({ a: schema.importAllocation, ref: schema.product.reference, designation: schema.purchaseOrderLine.designation, po: schema.purchaseOrder.number })
        .from(schema.importAllocation)
        .innerJoin(schema.product, eq(schema.product.id, schema.importAllocation.productId))
        .innerJoin(schema.purchaseOrderLine, eq(schema.purchaseOrderLine.id, schema.importAllocation.orderLineId))
        .innerJoin(schema.purchaseOrder, eq(schema.purchaseOrder.id, schema.purchaseOrderLine.orderId))
        .where(eq(schema.importAllocation.fileId, id))
        .orderBy(schema.importAllocation.id);
  const rows = open
    ? pv.rows
    : frozen.map(({ a, ref, designation, po }) => ({
        orderLineId: a.orderLineId,
        orderNumber: po,
        ref,
        designation,
        quantity: Number(a.quantity),
        baseValue: Number(a.baseValue),
        share: Number(a.share),
        unitBase: Number(a.landedUnitCost) - Number(a.unitExtra),
        unitExtra: Number(a.unitExtra),
        landedUnitCost: Number(a.landedUnitCost),
        stockIncrease: Number(a.stockIncrease),
      }));
  const taken = db.select({ id: schema.importFileOrder.orderId }).from(schema.importFileOrder);
  const candidates = edit
    ? await db
        .select({ id: schema.purchaseOrder.id, number: schema.purchaseOrder.number, supplier: schema.supplier.tradeName, currency: schema.purchaseOrder.currency })
        .from(schema.purchaseOrder)
        .innerJoin(schema.supplier, eq(schema.supplier.id, schema.purchaseOrder.supplierId))
        .where(and(notInArray(schema.purchaseOrder.status, ["draft", "pending", "cancelled"]), notInArray(schema.purchaseOrder.id, taken)))
        .orderBy(desc(schema.purchaseOrder.id))
        .limit(200)
    : [];
  const suppliers = pv.orders.length
    ? await db
        .select({ id: schema.purchaseOrder.id, supplier: schema.supplier.tradeName })
        .from(schema.purchaseOrder)
        .innerJoin(schema.supplier, eq(schema.supplier.id, schema.purchaseOrder.supplierId))
        .where(sql`${schema.purchaseOrder.id} in ${pv.orders.map((o) => o.id)}`)
    : [];
  const supplierOf = new Map(suppliers.map((s) => [s.id, s.supplier]));
  const history = await db
    .select()
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.entity, "import_file"), eq(schema.auditLog.entityId, String(id))))
    .orderBy(desc(schema.auditLog.at));
  const tax = pv.costs.reduce((s, c) => s + Number(c.taxMad), 0);
  const goods = rows.reduce((s, r) => s + r.baseValue, 0);
  const st = IMPORT_STATUS[file.status as keyof typeof IMPORT_STATUS];

  return (
    <>
      <PageHeader
        eyebrow="Dossier d'import"
        title={`${file.number} · ${file.label}`}
        description={
          <>
            {file.customsNumber ? `DUM ${file.customsNumber}` : "Déclaration en douane non saisie"}
            {file.customsDate && ` du ${formatDate(file.customsDate)}`} · {METHOD_LABELS[file.method as "value" | "quantity"]} · <span className={`badge ${st?.tone ?? ""}`}>{st?.label ?? file.status}</span>
            {file.closedAt && (
              <>
                {" "}
                le {formatDateTime(file.closedAt)} par {file.closedByName}
              </>
            )}
          </>
        }
        actions={
          <Link href="/achats/imports" className="btn btn-ghost">
            Retour
          </Link>
        }
      />

      <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
        <div className="flex flex-col gap-6">
          <section>
            <p className="eyebrow mb-3">Commandes du dossier</p>
            <div className="card overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th>Commande</th>
                    <th>Fournisseur</th>
                    <th>Statut</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {pv.orders.length === 0 && (
                    <tr>
                      <td colSpan={4} className="text-text-3">
                        Aucune commande rattachée.
                      </td>
                    </tr>
                  )}
                  {pv.orders.map((o) => (
                    <tr key={o.id}>
                      <td className="font-mono text-sm">
                        <Link href={`/achats/commandes/${o.id}`} className="hover:text-accent">
                          {o.number}
                        </Link>
                      </td>
                      <td>{supplierOf.get(o.id)}</td>
                      <td>
                        <PoBadge status={o.status} />
                      </td>
                      <td className="text-right">
                        {edit && (
                          <ActionForm action={detachOrder.bind(null, id, o.id)} submitLabel="Retirer" className="inline">
                            {null}
                          </ActionForm>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {edit && candidates.length > 0 && (
              <ActionForm action={attachOrder.bind(null, id)} submitLabel="Rattacher" resetOnSuccess className="card mt-2 flex flex-wrap items-end gap-3 p-4">
                <div className="min-w-[280px] flex-1">
                  <SelectField name="orderId" label="Ajouter une commande" empty="Choisir…" options={candidates.map((c) => ({ value: c.id, label: `${c.number} · ${c.supplier} (${c.currency})` }))} />
                </div>
              </ActionForm>
            )}
          </section>

          <section>
            <p className="eyebrow mb-3">Factures de frais d&apos;approche (MAD)</p>
            <div className="card overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th>Nature</th>
                    <th>Prestataire</th>
                    <th>Facture</th>
                    <th>Date</th>
                    <th className="text-right">HT</th>
                    <th className="text-right">TVA</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {pv.costs.length === 0 && (
                    <tr>
                      <td colSpan={7} className="text-text-3">
                        Aucun frais saisi.
                      </td>
                    </tr>
                  )}
                  {pv.costs.map((c) => (
                    <tr key={c.id}>
                      <td>{COST_CATEGORIES[c.category as keyof typeof COST_CATEGORIES] ?? c.category}</td>
                      <td className="text-text-2">{c.provider || "—"}</td>
                      <td className="text-sm">
                        {c.reference || "—"}
                        {c.fileKey && (
                          <a href={`/api/frais-import/${c.id}`} target="_blank" rel="noopener" className="ml-2 text-accent underline">
                            pièce
                          </a>
                        )}
                      </td>
                      <td className="text-text-2">{formatDate(c.costDate)}</td>
                      <td className="whitespace-nowrap text-right">{formatMoney(c.amountMad, "MAD")}</td>
                      <td className="whitespace-nowrap text-right text-text-2">{Number(c.taxMad) ? formatMoney(c.taxMad, "MAD") : "—"}</td>
                      <td className="text-right">{edit && <ActionForm action={removeCost.bind(null, id, c.id)} submitLabel="Retirer" confirm="Retirer ces frais ?" className="inline">
                          {null}
                        </ActionForm>}</td>
                    </tr>
                  ))}
                  {pv.costs.length > 0 && (
                    <tr className="font-medium">
                      <td colSpan={4}>Total des frais (hors TVA récupérable)</td>
                      <td className="whitespace-nowrap text-right">{formatMoney(pv.total, "MAD")}</td>
                      <td className="whitespace-nowrap text-right text-text-2">{tax ? formatMoney(tax, "MAD") : "—"}</td>
                      <td />
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {edit && (
              <ActionForm action={addCost.bind(null, id)} submitLabel="Ajouter les frais" resetOnSuccess className="card mt-2 grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-3">
                <SelectField name="category" label="Nature" empty="Choisir…" options={Object.entries(COST_CATEGORIES).map(([value, label]) => ({ value, label }))} required />
                <Field name="provider" label="Prestataire (transitaire, transporteur…)" maxLength={120} />
                <Field name="reference" label="N° de facture" maxLength={60} />
                <Field name="costDate" label="Date" type="date" defaultValue={todayMorocco()} required />
                <Field name="amountMad" label="Montant HT (MAD)" inputMode="decimal" required />
                <Field name="taxMad" label="TVA (MAD, récupérable)" inputMode="decimal" />
                <label className="field sm:col-span-2 xl:col-span-3">
                  <span>Facture scannée (facultatif)</span>
                  <input type="file" name="file" accept="application/pdf,image/jpeg,image/png,image/webp" className="text-sm" />
                </label>
              </ActionForm>
            )}
          </section>

          <section>
            <p className="eyebrow mb-3">{open ? "Aperçu de la répartition" : "Répartition appliquée"}</p>
            <div className="card overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th>Commande</th>
                    <th>Produit</th>
                    <th className="text-right">Qté reçue</th>
                    <th className="text-right">Valeur reçue</th>
                    <th className="text-right">Frais affectés</th>
                    <th className="text-right">Coût unitaire réception</th>
                    <th className="text-right">+ frais / unité</th>
                    <th className="text-right">Coût de revient unitaire</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={8} className="text-text-3">
                        Rien de reçu pour l&apos;instant.
                      </td>
                    </tr>
                  )}
                  {rows.map((r) => (
                    <tr key={r.orderLineId}>
                      <td className="font-mono text-sm">{r.orderNumber}</td>
                      <td>
                        <span className="font-mono text-sm">{r.ref}</span>
                        <span className="block text-xs text-text-3">{r.designation}</span>
                      </td>
                      <td className="text-right">{fmtQty(r.quantity)}</td>
                      <td className="whitespace-nowrap text-right">{formatMoney(r.baseValue, "MAD")}</td>
                      <td className="whitespace-nowrap text-right">{formatMoney(r.share, "MAD")}</td>
                      <td className="whitespace-nowrap text-right text-text-2">{formatMoney(r.unitBase, "MAD")}</td>
                      <td className="whitespace-nowrap text-right text-text-2">{formatMoney(r.unitExtra, "MAD")}</td>
                      <td className="whitespace-nowrap text-right font-medium">{formatMoney(r.landedUnitCost, "MAD")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {goods > 0 && (
                <p className="p-4 text-xs text-text-3">
                  Frais d&apos;approche : {formatMoney(pv.total, "MAD")} sur {formatMoney(goods, "MAD")} de marchandises, soit {((pv.total / goods) * 100).toLocaleString("fr-MA", { maximumFractionDigits: 1 })} %. À la clôture, le coût moyen du stock restant est recalculé ; la part des unités déjà sorties n&apos;augmente pas le stock.
                </p>
              )}
            </div>
          </section>
        </div>

        <aside className="flex flex-col gap-6">
          {open && can(me, "purchases", "edit") && (
            <section className="card p-5">
              <h2 className="mb-2 font-medium">Répartir les frais</h2>
              {pv.problems.length > 0 ? (
                <ul className="list-disc pl-5 text-sm text-text-2">
                  {pv.problems.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              ) : (
                <>
                  <p className="mb-3 text-sm text-text-2">Clôture le dossier : coût de revient figé, prix d&apos;achat et coût moyen des produits mis à jour.</p>
                  <ActionForm action={closeFileAction.bind(null, id)} submitLabel="Clôturer et répartir" confirm="Clôturer le dossier et répartir les frais sur le coût du stock ?">
                    {null}
                  </ActionForm>
                </>
              )}
            </section>
          )}
          {!open && can(me, "purchases", "validate") && (
            <details className="card p-5">
              <summary className="cursor-pointer font-medium">Rouvrir le dossier</summary>
              <p className="mt-2 text-xs text-text-3">Pour des frais oubliés ou erronés : la hausse du coût moyen est retirée, puis vous pourrez clôturer à nouveau.</p>
              <ActionForm action={reopenFileAction.bind(null, id)} submitLabel="Rouvrir" confirm="Rouvrir le dossier et annuler la répartition ?" className="mt-3 flex flex-col gap-3">
                <Field name="why" label="Raison" required />
              </ActionForm>
            </details>
          )}
          {edit && (
            <details className="card p-5">
              <summary className="cursor-pointer font-medium">Modifier l&apos;en-tête</summary>
              <ActionForm action={updateImportFile.bind(null, id)} submitLabel="Enregistrer" className="mt-3 grid gap-3">
                <HeadFields v={file} />
              </ActionForm>
            </details>
          )}
          {file.notes && <p className="card whitespace-pre-line p-5 text-sm">{file.notes}</p>}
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
