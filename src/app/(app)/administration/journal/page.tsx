import type { Metadata } from "next";
import Link from "next/link";
import { and, count, desc, eq, ilike, or, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/authz";
import { formatDateTime } from "@/lib/format";

export const metadata: Metadata = { title: "Journal d'activité" };

const PAGE_SIZE = 50;
const ENTITIES: Record<string, string> = { user: "Comptes", role: "Rôles", settings: "Paramètres", product: "Produits", category: "Catégories", brand: "Marques", supplier: "Fournisseurs", stock_movement: "Mouvements de stock", stock_lot: "Lots et séries", inventory: "Inventaires", import: "Imports Excel", purchase_order: "Commandes fournisseurs", purchase_receipt: "Réceptions", supplier_invoice: "Factures fournisseurs", import_file: "Dossiers d'import", expense: "Charges", recurring_expense: "Charges récurrentes", expense_category: "Catégories de charges", customer: "Clients", customer_category: "Catégories de clients", quote: "Devis", sales_order: "Commandes clients", delivery: "Livraisons", customer_return: "Retours clients", sales_invoice: "Factures clients", supplier_payment: "Paiements fournisseurs", activity: "Activités", prospect: "Prospects", opportunity: "Opportunités", customer_payment: "Paiements clients", payment_account: "Comptes et caisses" };

export default async function AuditPage({ searchParams }: PageProps<"/administration/journal">) {
  await requirePermission("audit", "view");
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const entity = typeof sp.entity === "string" && sp.entity in ENTITIES ? sp.entity : "";
  const page = Math.max(1, Number(sp.page) || 1);

  const where: SQL[] = [];
  if (entity) where.push(eq(schema.auditLog.entity, entity));
  if (q) where.push(or(ilike(schema.auditLog.summary, `%${q}%`), ilike(schema.auditLog.userName, `%${q}%`))!);
  const cond = where.length ? and(...where) : undefined;

  const [{ total }] = await db.select({ total: count() }).from(schema.auditLog).where(cond);
  const rows = await db
    .select()
    .from(schema.auditLog)
    .where(cond)
    .orderBy(desc(schema.auditLog.at), desc(schema.auditLog.id))
    .limit(PAGE_SIZE)
    .offset((page - 1) * PAGE_SIZE);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const link = (p: number) => `/administration/journal?${new URLSearchParams({ ...(q && { q }), ...(entity && { entity }), page: String(p) })}`;

  return (
    <>
      <PageHeader
        eyebrow="Administration"
        title="Journal d'activité"
        description="Chaque opération importante : qui, quand, depuis quelle adresse, avec les valeurs avant et après. Le journal ne peut pas être modifié depuis le TMS."
      />
      <form className="card mb-6 grid items-end gap-3 p-4 sm:grid-cols-[1fr_200px_auto]">
        <label className="field">
          <span>Rechercher (opération ou personne)</span>
          <input className="input" name="q" defaultValue={q} />
        </label>
        <label className="field">
          <span>Domaine</span>
          <select className="input" name="entity" defaultValue={entity}>
            <option value="">Tous</option>
            {Object.entries(ENTITIES).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <button className="btn btn-ghost">Filtrer</button>
      </form>

      <div className="card overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Par</th>
              <th>Opération</th>
              <th>Adresse IP</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={4} className="text-text-3">
                  Aucune opération.
                </td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="whitespace-nowrap text-text-2">{formatDateTime(r.at)}</td>
                <td className="whitespace-nowrap text-text-2">{r.userName ?? "Système"}</td>
                <td>
                  {r.summary}
                  {(r.before != null || r.after != null) && (
                    <details className="mt-1">
                      <summary className="cursor-pointer text-xs text-text-3">Détail avant / après</summary>
                      <div className="mt-2 grid gap-2 text-xs md:grid-cols-2">
                        <pre className="overflow-x-auto rounded-lg bg-surface-2 p-2">{JSON.stringify(r.before, null, 2) ?? "—"}</pre>
                        <pre className="overflow-x-auto rounded-lg bg-surface-2 p-2">{JSON.stringify(r.after, null, 2) ?? "—"}</pre>
                      </div>
                    </details>
                  )}
                </td>
                <td className="text-text-3">{r.ip ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-4 flex items-center justify-between text-sm text-text-2">
        <span>
          {total} opération(s) · page {page} / {pages}
        </span>
        <span className="flex gap-2">
          {page > 1 && (
            <Link className="btn btn-ghost btn-sm" href={link(page - 1)}>
              Précédente
            </Link>
          )}
          {page < pages && (
            <Link className="btn btn-ghost btn-sm" href={link(page + 1)}>
              Suivante
            </Link>
          )}
        </span>
      </div>
    </>
  );
}
