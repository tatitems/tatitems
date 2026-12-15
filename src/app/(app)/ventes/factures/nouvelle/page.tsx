import type { Metadata } from "next";
import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { db, schema, type Tx } from "@/db";
import { ActionForm, Field, TextAreaField } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/authz";
import { formatDate } from "@/lib/format";
import { todayMorocco } from "@/lib/lots";
import { invoiceableDeliveries } from "@/lib/sales-invoice";
import { saveInvoiceFromDeliveries } from "../actions";

export const metadata: Metadata = { title: "Nouvelle facture" };

export default async function NewInvoicePage({ searchParams }: PageProps<"/ventes/factures/nouvelle">) {
  await requirePermission("invoicing", "create");
  const sp = await searchParams;
  const customerId = typeof sp.client === "string" ? sp.client : "";
  const customers = await db.select({ id: schema.customer.id, code: schema.customer.code, name: schema.customer.name }).from(schema.customer).where(eq(schema.customer.active, true)).orderBy(asc(schema.customer.name));
  const dels = customerId ? await invoiceableDeliveries(db as unknown as Tx, customerId) : [];
  const today = todayMorocco();
  return (
    <>
      <PageHeader
        eyebrow="Ventes"
        title="Nouvelle facture"
        description="Choisissez le client, puis les bons de livraison à regrouper. Les acomptes déjà facturés d'une commande sur mesure sont déduits automatiquement."
        actions={
          <Link href="/ventes/factures" className="btn btn-ghost">
            Retour
          </Link>
        }
      />
      <form className="card mb-6 flex flex-wrap items-end gap-3 p-4">
        <label className="field min-w-[280px] flex-1">
          <span>Client</span>
          <select className="input" name="client" defaultValue={customerId}>
            <option value="">Choisir…</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} · {c.name}
              </option>
            ))}
          </select>
        </label>
        <button className="btn">Afficher ses bons</button>
      </form>
      {customerId &&
        (dels.length === 0 ? (
          <p className="card p-5 text-sm text-text-2">Aucun bon de livraison à facturer pour ce client.</p>
        ) : (
          <ActionForm action={saveInvoiceFromDeliveries} submitLabel="Créer le brouillon">
            <input type="hidden" name="customerId" value={customerId} />
            <section className="card p-6">
              <p className="eyebrow mb-3">Bons à facturer</p>
              <ul className="flex flex-col gap-2 text-sm">
                {dels.map(({ d, order }) => (
                  <li key={d.id}>
                    <label className="flex items-center gap-3">
                      <input type="checkbox" name="delivery" value={d.id} defaultChecked={dels.length === 1} />
                      <span className="font-mono">{d.number}</span>
                      <span className="text-text-3">
                        {order} · livré le {formatDate(d.deliveryDate)}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </section>
            <section className="card mt-2 grid gap-4 p-6 sm:grid-cols-3">
              <Field name="invoiceDate" label="Date de la facture" type="date" defaultValue={today} max={today} required />
              <div className="sm:col-span-2">
                <TextAreaField name="notes" label="Notes" rows={2} maxLength={1000} />
              </div>
            </section>
          </ActionForm>
        ))}
    </>
  );
}
