import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm, Field, FieldError, SelectField } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { formatDateTime } from "@/lib/format";
import { fmtQty } from "@/lib/stock-types";
import { StatusBadge } from "../../status-badge";
import { addInventoryLine, cancelInventory, saveCounts, validateInventory } from "../actions";
import { INVENTORY_STATUS } from "../status";

export const metadata: Metadata = { title: "Inventaire" };

export default async function InventoryPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requirePermission("stock", "view");
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const [inv] = await db
    .select({ i: schema.inventory, warehouse: schema.warehouse.name })
    .from(schema.inventory)
    .innerJoin(schema.warehouse, eq(schema.warehouse.code, schema.inventory.warehouse))
    .where(eq(schema.inventory.id, id));
  if (!inv) notFound();
  const { i } = inv;
  const open = i.status === "counting";
  const canCount = open && can(me, "stock", "edit");
  const canClose = open && can(me, "stock", "validate");

  const lines = await db
    .select({
      l: schema.inventoryLine,
      ref: schema.product.reference,
      designation: schema.product.designation,
      unit: schema.product.unitCode,
      lot: schema.stockLot.number,
    })
    .from(schema.inventoryLine)
    .innerJoin(schema.product, eq(schema.product.id, schema.inventoryLine.productId))
    .leftJoin(schema.stockLot, eq(schema.stockLot.id, schema.inventoryLine.lotId))
    .where(eq(schema.inventoryLine.inventoryId, id))
    .orderBy(asc(schema.inventoryLine.location), asc(schema.product.reference), asc(schema.stockLot.number));
  const counted = lines.filter((x) => x.l.counted != null);
  const gaps = counted.filter((x) => Number(x.l.counted) !== Number(x.l.expected));

  const moves = open
    ? []
    : await db
        .select()
        .from(schema.stockMovement)
        .where(and(eq(schema.stockMovement.docRef, i.number), eq(schema.stockMovement.reason, "Écart constaté à l'inventaire")))
        .orderBy(asc(schema.stockMovement.id));
  const products = canCount
    ? (
        await db
          .select({ id: schema.product.id, ref: schema.product.reference, name: schema.product.designation })
          .from(schema.product)
          .where(eq(schema.product.isKit, false))
          .orderBy(asc(schema.product.reference))
      ).map((p) => ({ value: p.id, label: `${p.ref} – ${p.name}` }))
    : [];

  return (
    <>
      <PageHeader
        eyebrow={`Inventaire · ${inv.warehouse}`}
        title={i.number}
        description={
          open
            ? "Comptage en cours : les mouvements de ce dépôt sont bloqués. Saisissez la quantité réellement trouvée (0 si l'article est absent)."
            : `${INVENTORY_STATUS[i.status]} le ${formatDateTime(i.closedAt)} par ${i.closedByName ?? "—"}.`
        }
        actions={
          <Link href="/stock/inventaires" className="btn btn-ghost">
            Retour
          </Link>
        }
      />

      <div className="mb-6 flex flex-wrap gap-x-8 gap-y-2 text-sm">
        <span>
          Statut : <span className={`badge ${open ? "badge-accent" : i.status === "validated" ? "badge-ok" : ""}`}>{INVENTORY_STATUS[i.status]}</span>
        </span>
        <span className="text-text-2">
          Lancé le {formatDateTime(i.startedAt)} par {i.startedByName}
        </span>
        <span className="text-text-2">
          Comptées : {counted.length} / {lines.length} · Écarts : {gaps.length}
        </span>
      </div>
      {i.note && <p className="mb-6 whitespace-pre-line text-sm text-text-2">{i.note}</p>}

      <ActionForm action={saveCounts.bind(null, id)} submitLabel="Enregistrer le comptage" noSubmit={!canCount} className="flex flex-col gap-4">
        <div className="card overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>Emplacement</th>
                <th>Produit</th>
                <th>Lot / série</th>
                <th className="text-right">Stock système</th>
                <th className="text-right">Compté</th>
                <th className="text-right">Écart</th>
              </tr>
            </thead>
            <tbody>
              {lines.length === 0 && (
                <tr>
                  <td colSpan={6} className="text-text-3">
                    Aucun stock dans ce dépôt au lancement. Ajoutez ci-dessous les articles trouvés.
                  </td>
                </tr>
              )}
              {lines.map(({ l, ref, designation, unit, lot }) => {
                const diff = l.counted == null ? null : Number(l.counted) - Number(l.expected);
                return (
                  <tr key={l.id}>
                    <td className="text-text-2">{l.location || "—"}</td>
                    <td>
                      <span className="font-mono text-sm">{ref}</span>
                      <span className="block text-xs text-text-3">{designation}</span>
                    </td>
                    <td className="text-text-2">{lot ?? "—"}</td>
                    <td className="whitespace-nowrap text-right text-text-2">
                      {fmtQty(Number(l.expected))} {unit}
                    </td>
                    <td className="text-right">
                      {canCount ? (
                        <>
                          <input
                            className="input ml-auto w-24 text-right"
                            name={`c_${l.id}`}
                            inputMode="decimal"
                            defaultValue={l.counted == null ? "" : fmtQty(Number(l.counted))}
                            aria-label={`Quantité comptée ${ref}${lot ? ` lot ${lot}` : ""}`}
                          />
                          <FieldError name={`c_${l.id}`} />
                        </>
                      ) : l.counted == null ? (
                        "—"
                      ) : (
                        fmtQty(Number(l.counted))
                      )}
                    </td>
                    <td className={`text-right font-medium ${diff == null || diff === 0 ? "text-text-3" : diff > 0 ? "text-ok" : "text-err"}`}>
                      {diff == null ? "" : diff === 0 ? "0" : `${diff > 0 ? "+" : "−"}${fmtQty(Math.abs(diff))}`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </ActionForm>

      {canCount && (
        <details className="card mt-6 p-5">
          <summary className="cursor-pointer font-medium">Ajouter un article trouvé hors liste</summary>
          <p className="mt-2 text-sm text-text-2">Produit présent physiquement mais absent de la liste : autre emplacement, lot inconnu du système…</p>
          <ActionForm action={addInventoryLine.bind(null, id)} submitLabel="Ajouter" resetOnSuccess className="mt-4 grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <SelectField name="productId" label="Produit" options={products} empty="— Choisir —" required />
            <Field name="location" label="Emplacement" placeholder="ex. A-02" />
            <Field name="lotNumber" label="N° de lot ou de série" hint="Obligatoire pour un produit suivi" />
            <Field name="expiryDate" label="Expiration (lot nouveau)" type="date" />
            <Field name="counted" label="Quantité comptée" inputMode="decimal" required />
          </ActionForm>
        </details>
      )}

      {canClose && (
        <section className="mt-8 grid gap-6 lg:grid-cols-2">
          <div className="card p-5">
            <h2 className="mb-1 font-medium">Valider l&apos;inventaire</h2>
            <p className="mb-4 text-sm text-text-2">
              Chaque écart devient un mouvement « Écart d&apos;inventaire », puis le dépôt est débloqué. Toutes les lignes doivent être comptées.
            </p>
            <ActionForm action={validateInventory.bind(null, id)} submitLabel="Valider et passer les écarts" confirm={`Valider l'inventaire ? ${gaps.length} écart(s) connus seront passés en stock.`}>
              {null}
            </ActionForm>
          </div>
          <div className="card p-5">
            <h2 className="mb-1 font-medium">Annuler l&apos;inventaire</h2>
            <p className="mb-4 text-sm text-text-2">Aucun écart n&apos;est passé ; le dépôt est débloqué.</p>
            <ActionForm action={cancelInventory.bind(null, id)} submitLabel="Annuler l'inventaire" confirm="Annuler cet inventaire ? Le comptage saisi sera abandonné.">
              <Field name="why" label="Raison" required />
            </ActionForm>
          </div>
        </section>
      )}

      {moves.length > 0 && (
        <section className="mt-8">
          <p className="eyebrow mb-3">Écarts passés en stock</p>
          <div className="card overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>N°</th>
                  <th>Type</th>
                  <th className="text-right">Quantité</th>
                  <th>Statut</th>
                </tr>
              </thead>
              <tbody>
                {moves.map((m) => (
                  <tr key={m.id}>
                    <td className="font-mono text-sm">
                      <Link href={`/stock/mouvements/${m.id}`} className="hover:text-accent">
                        {m.number}
                      </Link>
                    </td>
                    <td>{m.type === "inventory_in" ? "Écart d'inventaire (+)" : "Écart d'inventaire (−)"}</td>
                    <td className="text-right">{fmtQty(Number(m.quantity))}</td>
                    <td>
                      <StatusBadge status={m.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
