import type { Metadata } from "next";
import Link from "next/link";
import { desc, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { formatDate } from "@/lib/format";
import { IMPORT_STATUS } from "@/lib/landed-cost-types";
import { formatMoney } from "@/lib/purchase";
import { NoCosts } from "../commandes/no-costs";

export const metadata: Metadata = { title: "Dossiers d'import" };

export default async function ImportFilesPage() {
  const me = await requirePermission("purchases", "view");
  if (!me.permissions.has("special:costs")) return <NoCosts />;
  const rows = await db
    .select({
      f: schema.importFile,
      orders: sql<string>`(select string_agg(po.number, ', ' order by po.number) from ${schema.importFileOrder} ifo join ${schema.purchaseOrder} po on po.id = ifo.order_id where ifo.file_id = ${schema.importFile.id})`,
      costs: sql<string>`(select coalesce(sum(amount_mad), 0) from ${schema.importCost} c where c.file_id = ${schema.importFile.id})`,
    })
    .from(schema.importFile)
    .orderBy(desc(schema.importFile.id))
    .limit(200);

  return (
    <>
      <PageHeader
        eyebrow="Achats"
        title="Dossiers d'import"
        description="Commandes importées, déclaration en douane et frais d'approche (transport, assurance, droits, transit), répartis sur le coût de revient."
        actions={
          can(me, "purchases", "create") && (
            <Link href="/achats/imports/nouveau" className="btn btn-primary">
              Nouveau dossier
            </Link>
          )
        }
      />
      <div className="card overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>N°</th>
              <th>Libellé</th>
              <th>Commandes</th>
              <th>DUM</th>
              <th className="text-right">Frais HT</th>
              <th>Statut</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="text-text-3">
                  Aucun dossier d&apos;import.
                </td>
              </tr>
            )}
            {rows.map(({ f, orders, costs }) => (
              <tr key={f.id}>
                <td className="font-mono text-sm">
                  <Link href={`/achats/imports/${f.id}`} className="hover:text-accent">
                    {f.number}
                  </Link>
                </td>
                <td>{f.label}</td>
                <td className="font-mono text-sm text-text-2">{orders ?? "—"}</td>
                <td className="text-sm text-text-2">
                  {f.customsNumber || "—"}
                  {f.customsDate && <span className="block text-xs">{formatDate(f.customsDate)}</span>}
                </td>
                <td className="whitespace-nowrap text-right">{formatMoney(costs, "MAD")}</td>
                <td>
                  <span className={`badge ${IMPORT_STATUS[f.status as keyof typeof IMPORT_STATUS]?.tone ?? ""}`}>{IMPORT_STATUS[f.status as keyof typeof IMPORT_STATUS]?.label ?? f.status}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
