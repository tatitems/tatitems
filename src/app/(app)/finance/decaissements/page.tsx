import type { Metadata } from "next";
import { desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm, Field } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { formatDate } from "@/lib/format";
import { PAY_METHOD, type PayMethod } from "@/lib/payment-rules";
import { formatMad } from "@/lib/pricing";
import { thresholdValue } from "@/lib/settings";
import { cancelSupplierPaymentAction, validateAction } from "./actions";

export const metadata: Metadata = { title: "Paiements fournisseurs" };
const STATUS: Record<string, { label: string; tone: string }> = { pending: { label: "À valider", tone: "badge-accent" }, paid: { label: "Payé", tone: "badge-ok" }, cancelled: { label: "Annulé", tone: "" } };

export default async function SupplierPaymentsPage() {
  const me = await requirePermission("payments", "view");
  const rows = await db
    .select({ p: schema.supplierPayment, supplier: schema.supplier.tradeName, account: schema.paymentAccount.name })
    .from(schema.supplierPayment)
    .innerJoin(schema.supplier, eq(schema.supplier.id, schema.supplierPayment.supplierId))
    .innerJoin(schema.paymentAccount, eq(schema.paymentAccount.id, schema.supplierPayment.accountId))
    .orderBy(desc(schema.supplierPayment.id))
    .limit(100);
  const suppliers = can(me, "payments", "create") ? await db.select({ id: schema.supplier.id, code: schema.supplier.code, name: schema.supplier.tradeName }).from(schema.supplier).where(eq(schema.supplier.active, true)).orderBy(schema.supplier.tradeName) : [];
  const decide = can(me, "payments", "validate");
  const threshold = await thresholdValue("supplier_payment", 20000);
  return (
    <>
      <PageHeader eyebrow="Finance" title="Paiements fournisseurs" description={`Au-delà de ${formatMad(threshold)}, le paiement attend la validation d'une autre personne que celle qui l'a créé.`} />
      {suppliers.length > 0 && (
        <form action="/finance/decaissements/nouveau" className="card mb-4 flex flex-wrap items-end gap-3 p-4">
          <label className="field min-w-[260px] flex-1">
            <span>Enregistrer un paiement à</span>
            <select className="input" name="fournisseur" required>
              <option value="">Choisir le fournisseur…</option>
              {suppliers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} · {c.name}
                </option>
              ))}
            </select>
          </label>
          <button className="btn btn-primary">Continuer</button>
        </form>
      )}
      <div className="card overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>N°</th>
              <th>Date</th>
              <th>Fournisseur</th>
              <th>Moyen</th>
              <th>Compte</th>
              <th className="text-right">Montant</th>
              <th>Statut</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={8} className="text-text-3">
                  Aucun paiement fournisseur.
                </td>
              </tr>
            )}
            {rows.map(({ p, supplier, account }) => (
              <tr key={p.id}>
                <td className="font-mono text-sm">{p.number}</td>
                <td className="whitespace-nowrap text-text-2">{formatDate(p.paymentDate)}</td>
                <td>{supplier}</td>
                <td className="text-text-2">{PAY_METHOD[p.method as PayMethod] ?? p.method}</td>
                <td className="text-text-2">{account}</td>
                <td className="whitespace-nowrap text-right">
                  {p.amount} {p.currency}
                  {p.currency !== "MAD" && <span className="block text-xs text-text-3">{formatMad(Number(p.amountMad))}</span>}
                </td>
                <td>
                  <span className={`badge ${STATUS[p.status]?.tone ?? ""}`}>{STATUS[p.status]?.label ?? p.status}</span>
                  <span className="block text-xs text-text-3">par {p.createdByName}</span>
                  {p.decidedByName && (
                    <span className="block text-xs text-text-3">
                      {p.status === "paid" ? "validé" : "refusé"} par {p.decidedByName}
                      {p.decisionNote && p.status === "cancelled" ? ` : ${p.decisionNote}` : ""}
                    </span>
                  )}
                </td>
                <td>
                  {decide && p.status !== "cancelled" && (
                    <div className="flex flex-col gap-2">
                      {p.status === "pending" && p.createdBy !== me.id && (
                        <ActionForm action={validateAction.bind(null, p.id)} submitLabel="Valider" confirm="Valider ce paiement ?" className="flex">
                          {null}
                        </ActionForm>
                      )}
                      <ActionForm action={cancelSupplierPaymentAction.bind(null, p.id)} submitLabel={p.status === "pending" ? "Refuser" : "Annuler"} confirm="Annuler ce paiement ? Les factures redeviennent à payer." className="flex gap-2">
                        <Field name="why" label="Raison" required maxLength={300} />
                      </ActionForm>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
