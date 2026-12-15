"use client";
import { useState } from "react";
import { ActionForm, Field, TextAreaField } from "@/components/action-form";
import { saveReturn } from "./actions";

export type PickOpt = { pickId: number; ref: string; designation: string; lot: string | null; delivered: number; returnable: number };

const n = (v: string) => {
  const x = Number(v.replace(",", "."));
  return Number.isFinite(x) ? x : 0;
};
const fmt = (x: number) => new Intl.NumberFormat("fr-MA", { maximumFractionDigits: 3 }).format(x);

export function ReturnForm({ deliveryId, picks, today }: { deliveryId: number; picks: PickOpt[]; today: string }) {
  const [qty, setQty] = useState<Record<number, string>>({});
  const lines = picks.filter((p) => n(qty[p.pickId] ?? "") > 0).map((p) => ({ pickId: p.pickId, quantity: n(qty[p.pickId]) }));
  return (
    <ActionForm action={saveReturn.bind(null, deliveryId)} submitLabel="Enregistrer le retour (Quarantaine)" confirm="Enregistrer le retour ? Les produits entrent en Quarantaine.">
      <input type="hidden" name="lines" value={JSON.stringify(lines)} />
      <section className="card grid gap-4 p-6 sm:grid-cols-3">
        <Field name="date" label="Date du retour" type="date" defaultValue={today} max={today} required />
        <div className="sm:col-span-2">
          <Field name="reason" label="Motif du retour" required maxLength={500} placeholder="ex. emballage abîmé, lot rappelé, erreur de commande" />
        </div>
        <div className="sm:col-span-3">
          <TextAreaField name="notes" label="Notes" rows={2} maxLength={1000} />
        </div>
      </section>
      <section className="card mt-2 overflow-x-auto p-4">
        <table className="table">
          <thead>
            <tr>
              <th>Produit</th>
              <th>Lot ou série</th>
              <th className="text-right">Livré</th>
              <th className="text-right">Retournable</th>
              <th className="w-32 text-right">Retourné</th>
            </tr>
          </thead>
          <tbody>
            {picks.map((p) => (
              <tr key={p.pickId}>
                <td>
                  <span className="font-mono text-sm">{p.ref}</span>
                  <span className="block text-xs text-text-3">{p.designation}</span>
                </td>
                <td>{p.lot ?? "—"}</td>
                <td className="text-right text-text-2">{fmt(p.delivered)}</td>
                <td className="text-right">{fmt(p.returnable)}</td>
                <td>
                  <input className="input text-right" inputMode="decimal" disabled={p.returnable <= 0} aria-label={`Retourné ${p.ref} ${p.lot ?? ""}`} value={qty[p.pickId] ?? ""} onChange={(e) => setQty((q) => ({ ...q, [p.pickId]: e.target.value }))} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </ActionForm>
  );
}
