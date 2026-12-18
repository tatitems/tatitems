"use client";
import { useState } from "react";
import { ActionForm, CheckField, Field, SelectField, TextAreaField } from "@/components/action-form";
import { PAY_METHOD } from "@/lib/payment-rules";
import { saveSupplierPayment } from "./actions";

export type PayableInv = { id: number; number: string; supplierRef: string; dueDate: string | null; currency: string; left: number };
export type Account = { id: number; name: string; kind: string };

const n = (v: string) => {
  const x = Number(v.replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(x) ? x : 0;
};
const fmt = (x: number) => new Intl.NumberFormat("fr-MA", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(x);

export function SupplierPaymentForm({ supplierId, invoices, accounts, today, threshold }: { supplierId: string; invoices: PayableInv[]; accounts: Account[]; today: string; threshold: number }) {
  const [parts, setParts] = useState<Record<number, string>>({});
  const [method, setMethod] = useState("transfer");
  const [rate, setRate] = useState("1");
  const chosen = invoices.filter((i) => n(parts[i.id] ?? "") > 0);
  const currencies = [...new Set(chosen.map((i) => i.currency))];
  const sum = chosen.reduce((s, i) => s + n(parts[i.id] ?? ""), 0);
  const mad = currencies[0] === "MAD" ? sum : sum * (n(rate) || 0);
  const shown = accounts.filter((a) => (method === "cash" ? a.kind === "cash" : a.kind === "bank"));
  return (
    <ActionForm action={saveSupplierPayment} submitLabel="Enregistrer le paiement">
      <input type="hidden" name="supplierId" value={supplierId} />
      <section className="card grid gap-4 p-6 sm:grid-cols-3">
        <SelectField name="method" label="Moyen de paiement" value={method} onChange={(e) => setMethod(e.target.value)} options={Object.entries(PAY_METHOD).map(([value, label]) => ({ value, label }))} required />
        <SelectField name="accountId" label="Compte ou caisse" key={method} options={shown.map((a) => ({ value: a.id, label: a.name }))} required />
        <Field name="date" label="Date" type="date" defaultValue={today} max={today} required />
        <Field name="exchangeRate" label="Taux de change du jour" hint="1 pour des factures en MAD" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} />
        <Field name="reference" label="Référence" hint="Numéro du virement ou du chèque" maxLength={100} />
        <div className="sm:col-span-3">
          <TextAreaField name="notes" label="Notes" rows={2} maxLength={1000} />
        </div>
        <div className="sm:col-span-3">
          <CheckField name="force" label="Enregistrer malgré un doublon éventuel (même montant, même référence)" />
        </div>
      </section>
      <section className="card mt-2 overflow-x-auto p-4">
        <p className="eyebrow mb-3">Factures « bon à payer »</p>
        {invoices.length === 0 ? (
          <p className="text-sm text-text-2">Aucune facture à payer pour ce fournisseur.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Facture</th>
                <th>Réf. fournisseur</th>
                <th>Échéance</th>
                <th className="text-right">Reste à payer</th>
                <th className="w-36 text-right">Part réglée</th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((i) => (
                <tr key={i.id}>
                  <td className="font-mono text-sm">{i.number}</td>
                  <td className="text-text-2">{i.supplierRef}</td>
                  <td className="text-text-2">{i.dueDate ?? "—"}</td>
                  <td className="text-right">
                    {fmt(i.left)} {i.currency}
                  </td>
                  <td>
                    <input className="input text-right" name={`part-${i.id}`} inputMode="decimal" aria-label={`Part ${i.number}`} value={parts[i.id] ?? ""} onChange={(e) => setParts((p) => ({ ...p, [i.id]: e.target.value }))} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="mt-3 text-right text-sm text-text-2">
          Total {fmt(sum)} {currencies[0] ?? ""} ≈ {fmt(mad)} MAD
          {currencies.length > 1 && <span className="ml-2 text-err">Une seule devise par paiement.</span>}
          {mad > threshold && <span className="ml-2 text-warn">Au-delà de {fmt(threshold)} MAD : une autre personne doit valider.</span>}
        </p>
      </section>
    </ActionForm>
  );
}
