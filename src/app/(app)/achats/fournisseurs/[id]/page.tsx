import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm, FieldError } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { countryName } from "@/lib/countries";
import { formatDate, formatDateTime } from "@/lib/format";
import { formatMoney } from "@/lib/purchase";
import { PoBadge } from "../../commandes/po-badge";
import { deleteSupplierFile, saveSupplier, setSupplierActive, uploadSupplierFiles } from "../actions";
import { loadCurrencies, SupplierForm } from "../supplier-form";

export const metadata: Metadata = { title: "Fournisseur" };

const kb = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} Mo` : `${Math.max(1, Math.round(n / 1024))} Ko`);

export default async function SupplierPage({ params }: PageProps<"/achats/fournisseurs/[id]">) {
  const { id } = await params;
  const me = await requirePermission("purchases", "view");
  const edit = can(me, "purchases", "edit");

  const [s] = await db.select().from(schema.supplier).where(eq(schema.supplier.id, id));
  const orders = await db.select().from(schema.purchaseOrder).where(eq(schema.purchaseOrder.supplierId, id)).orderBy(desc(schema.purchaseOrder.id)).limit(50);
  if (!s) notFound();
  const files = await db.select().from(schema.supplierFile).where(eq(schema.supplierFile.supplierId, id)).orderBy(asc(schema.supplierFile.createdAt));
  const history = await db
    .select()
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.entity, "supplier"), eq(schema.auditLog.entityId, id)))
    .orderBy(desc(schema.auditLog.at))
    .limit(15);

  return (
    <>
      <PageHeader
        eyebrow={`Fournisseur · ${s.code}`}
        title={s.tradeName}
        description={
          <>
            {countryName(s.country)}
            {s.city && ` · ${s.city}`} · {s.currency} · documents en {s.docLanguage === "en" ? "anglais" : "français"} · {s.active ? "Actif" : "Inactif"}
          </>
        }
        actions={
          <Link href="/achats/fournisseurs" className="btn btn-ghost">
            Retour
          </Link>
        }
      />

      <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
        <SupplierForm action={saveSupplier.bind(null, id)} currencies={await loadCurrencies()} s={s} disabled={!edit} />

        <aside className="flex flex-col gap-6">
          <section className="card p-5">
            <h2 className="mb-3 font-medium">Contrats, certificats du fabricant</h2>
            {files.length === 0 && <p className="text-sm text-text-3">Aucun document.</p>}
            <ul className="flex flex-col gap-2 text-sm">
              {files.map((f) => (
                <li key={f.id} className="flex items-center gap-2">
                  <a href={`/api/fichiers/${f.id}`} target="_blank" rel="noreferrer" className="flex-1 truncate hover:text-accent">
                    {f.name}
                  </a>
                  <span className="text-xs text-text-3">{kb(f.size)}</span>
                  {edit && (
                    <ActionForm action={deleteSupplierFile.bind(null, f.id)} submitLabel="×" confirm={`Retirer « ${f.name} » ?`} className="inline">
                      {null}
                    </ActionForm>
                  )}
                </li>
              ))}
            </ul>
            {edit && (
              <div className="mt-4 border-t border-line pt-4">
                <p className="mb-2 text-xs text-text-3">PDF, JPEG, PNG ou WebP, 10 Mo au plus par fichier.</p>
                <ActionForm action={uploadSupplierFiles.bind(null, id)} submitLabel="Envoyer" resetOnSuccess>
                  <input type="file" name="files" multiple accept="application/pdf,image/jpeg,image/png,image/webp" className="text-sm" />
                  <FieldError name="files" />
                </ActionForm>
              </div>
            )}
          </section>

          {edit && (
            <section className="card p-5">
              <h2 className="mb-1 font-medium">{s.active ? "Désactiver le fournisseur" : "Réactiver le fournisseur"}</h2>
              <p className="mb-3 text-xs text-text-3">
                {s.active ? "Il ne sera plus proposé dans les nouvelles commandes ; son historique reste consultable." : "Il sera de nouveau proposé."}
              </p>
              <ActionForm
                action={setSupplierActive.bind(null, id, !s.active)}
                submitLabel={s.active ? "Désactiver" : "Réactiver"}
                confirm={s.active ? "Désactiver ce fournisseur ?" : undefined}
              >
                {null}
              </ActionForm>
            </section>
          )}
        </aside>
      </div>

      <section className="mt-8">
        <div className="mb-3 flex items-center justify-between gap-4">
          <p className="eyebrow">Historique des achats</p>
          {can(me, "purchases", "create") && me.permissions.has("special:costs") && s.active && (
            <Link href={`/achats/commandes/nouveau?fournisseur=${s.id}`} className="btn btn-ghost">
              Nouvelle commande
            </Link>
          )}
        </div>
        <div className="card overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>N°</th>
                <th>Date</th>
                <th>Statut</th>
                {me.permissions.has("special:costs") && <th className="text-right">Total TTC</th>}
              </tr>
            </thead>
            <tbody>
              {orders.length === 0 && (
                <tr>
                  <td colSpan={4} className="text-text-3">
                    Aucune commande.
                  </td>
                </tr>
              )}
              {orders.map((o) => (
                <tr key={o.id}>
                  <td className="font-mono text-sm">
                    <Link href={`/achats/commandes/${o.id}`} className="hover:text-accent">
                      {o.number}
                    </Link>
                  </td>
                  <td className="text-text-2">{formatDate(o.orderDate)}</td>
                  <td>
                    <PoBadge status={o.status} />
                  </td>
                  {me.permissions.has("special:costs") && <td className="text-right">{formatMoney(o.totalTtc, o.currency)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="mt-8">
        <p className="eyebrow mb-3">Historique de la fiche</p>
        <div className="card overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Par</th>
                <th>Opération</th>
              </tr>
            </thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.id}>
                  <td className="whitespace-nowrap text-text-2">{formatDateTime(h.at)}</td>
                  <td className="text-text-2">{h.userName ?? "Système"}</td>
                  <td>{h.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
