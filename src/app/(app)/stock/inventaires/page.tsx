import type { Metadata } from "next";
import Link from "next/link";
import { asc, desc, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm, Field, SelectField } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { formatDateTime } from "@/lib/format";
import { startInventoryAction } from "./actions";

export const metadata: Metadata = { title: "Inventaires" };

import { INVENTORY_STATUS } from "./status";

export default async function InventoriesPage() {
  const me = await requirePermission("stock", "view");
  const rows = await db
    .select({
      id: schema.inventory.id,
      number: schema.inventory.number,
      status: schema.inventory.status,
      warehouse: schema.warehouse.name,
      startedAt: schema.inventory.startedAt,
      startedBy: schema.inventory.startedByName,
      closedAt: schema.inventory.closedAt,
      lines: sql<number>`(select count(*)::int from inventory_line l where l.inventory_id = ${schema.inventory.id})`,
      counted: sql<number>`(select count(*)::int from inventory_line l where l.inventory_id = ${schema.inventory.id} and l.counted is not null)`,
    })
    .from(schema.inventory)
    .innerJoin(schema.warehouse, eq(schema.warehouse.code, schema.inventory.warehouse))
    .orderBy(desc(schema.inventory.id))
    .limit(100);
  const warehouses = await db.select().from(schema.warehouse).where(eq(schema.warehouse.active, true)).orderBy(asc(schema.warehouse.name));
  const busy = new Set(rows.filter((r) => r.status === "counting").map((r) => r.warehouse));

  return (
    <>
      <PageHeader
        eyebrow="Stock"
        title="Inventaires"
        description="Comptage physique d'un dépôt. Pendant l'inventaire, les mouvements de ce dépôt sont bloqués ; à la validation, chaque écart devient un mouvement tracé."
      />

      {can(me, "stock", "validate") && (
        <div className="card mb-8 max-w-[720px] p-6">
          <h2 className="mb-1 text-lg font-medium">Lancer un inventaire</h2>
          <p className="mb-4 text-sm text-text-2">
            Le stock du dépôt est figé au lancement. Faites-le quand aucune réception ni livraison n&apos;est prévue.
          </p>
          <ActionForm action={startInventoryAction} submitLabel="Lancer l'inventaire" confirm="Lancer l'inventaire ? Les mouvements de ce dépôt seront bloqués jusqu'à sa clôture." className="grid items-end gap-3 sm:grid-cols-2">
            <SelectField
              name="warehouse"
              label="Dépôt"
              options={warehouses.filter((w) => !busy.has(w.name)).map((w) => ({ value: w.code, label: w.name }))}
              empty="— Choisir —"
              required
            />
            <Field name="note" label="Note" placeholder="ex. inventaire annuel" />
          </ActionForm>
        </div>
      )}

      <div className="card overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>N°</th>
              <th>Dépôt</th>
              <th>Statut</th>
              <th>Lancé le</th>
              <th>Par</th>
              <th className="text-right">Lignes comptées</th>
              <th>Clos le</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={7} className="text-text-3">
                  Aucun inventaire.
                </td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="whitespace-nowrap font-mono text-sm">
                  <Link href={`/stock/inventaires/${r.id}`} className="hover:text-accent">
                    {r.number}
                  </Link>
                </td>
                <td>{r.warehouse}</td>
                <td>
                  <span className={`badge ${r.status === "counting" ? "badge-accent" : r.status === "validated" ? "badge-ok" : ""}`}>{INVENTORY_STATUS[r.status]}</span>
                </td>
                <td className="whitespace-nowrap text-text-2">{formatDateTime(r.startedAt)}</td>
                <td className="text-text-2">{r.startedBy}</td>
                <td className="text-right">
                  {r.counted} / {r.lines}
                </td>
                <td className="whitespace-nowrap text-text-2">{r.closedAt ? formatDateTime(r.closedAt) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
