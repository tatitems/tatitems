"use client";
import { useState } from "react";
import { ActionForm, CheckField, Field, SelectField, TextAreaField } from "@/components/action-form";
import { PAY_METHOD, autoAllocate } from "@/lib/payment-rules";
import { savePayment } from "./actions";

export type OpenInv = { id: number; number: string; dueDate: string; left: number };
export type Account = { id: number; name: string; kind: string };

const n = (v: string) => {
  const x = Number(v.replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(x) ? x : 0;
};
const fmt = (x: number) => new Intl.NumberFormat("fr-MA", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(x);

export function PaymentForm({ customerId, invoices, accounts, today }: { customerId: string; invoices: OpenInv[]; accounts: Account[]; today: string }) {
  const [amount, setAmount] = useState("");
  const [parts, setParts] = useState<Record<number, string>>({});
  const [method, setMethod] = useState("transfer");
  const sum = invoices.reduce((s, i) => s + n(parts[i.id] ?? ""), 0);
  const total = n(amount);
  const fill = () => {
    const r = autoAllocate(invoices.map((i) => ({ id: i.id, dueDate: i.dueDate, left: i.left })), total);
    setParts(Object.fromEntries(r.allocations.map((a) => [a.invoiceId, String(a.amount)])));
  };
  const shown = accounts.filter((a) => (method === "cash" ? a.kind === "cash" : a.kind === "bank"));
  return (
    <ActionForm action={savePayment} submitLabel="Enregistrer le paiement">
      <input type="hidden" name="customerId" value={customerId} />
      <section className="card grid gap-4 p-6 sm:grid-cols-3">
        <SelectField name="method" label="Moyen de paiement" value={method} onChange={(e) => setMethod(e.target.value)} options={Object.entries(PAY_METHOD).map(([value, label]) => ({ value, label }))} required />
        <SelectField name="accountId" label="Compte ou caisse" key={method} options={shown.map((a) => ({ value: a.id, label: a.name }))} required />
        <Field name="date" label="Date" type="date" defaultValue={today} max={today} required />
        <Field name="amount" label="Montant (MAD)" inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} />
        <Field name="reference" label="Référence" hint="Numéro de chèque ou de virement" maxLength={100} />
        <div className="sm:col-span-3">
          <TextAreaField name="notes" label="Notes" rows={2} maxLength={1000} />
        </div>
        <div className="sm:col-span-3">
          <CheckField name="force" label="Enregistrer malgré un doublon éventuel (même montant, même référence)" />
        </div>
      </section>
      <section className="card mt-2 overflow-x-auto p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <p className="eyebrow">Répartition sur les factures du client</p>
          <button type="button" className="btn btn-ghost" onClick={fill} disabled={total <= 0 || invoices.length === 0}>
            Répartir automatiquement
          </button>
        </div>
        {invoices.length === 0 ? (
          <p className="text-sm text-text-2">Aucune facture à régler : le montant sera gardé en avance du client.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Facture</th>
                <th>Échéance</th>
                <th className="text-right">Reste à payer</th>
                <th className="w-36 text-right">Part réglée</th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((i) => (
                <tr key={i.id}>
                  <td className="font-mono text-sm">{i.number}</td>
                  <td className="text-text-2">{i.dueDate}</td>
                  <td className="text-right">{fmt(i.left)}</td>
                  <td>
                    <input className="input text-right" name={`part-${i.id}`} inputMode="decimal" aria-label={`Part ${i.number}`} value={parts[i.id] ?? ""} onChange={(e) => setParts((p) => ({ ...p, [i.id]: e.target.value }))} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="mt-3 text-right text-sm text-text-2">
          Réparti {fmt(sum)} · avance {fmt(Math.max(0, total - sum))}
          {sum > total + 0.004 && <span className="ml-2 text-err">Les parts dépassent le paiement.</span>}
        </p>
      </section>
    </ActionForm>
  );
}
