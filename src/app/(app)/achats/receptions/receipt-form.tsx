"use client";
import { useState } from "react";
import { ActionForm, Field, SelectField, TextAreaField } from "@/components/action-form";
import { fmtQty } from "@/lib/stock-types";
import { createReceipt } from "./actions";

export type ReceiptLineOpt = {
  id: number;
  position: number;
  ref: string;
  designation: string;
  unit: string;
  remaining: number;
  tracking: string;
  expiryManaged: boolean;
};
type Row = {
  key: string;
  orderLineId: number;
  quantity: string;
  conforming: boolean;
  issue: string;
  lot: string;
  serials: string;
  expiryDate: string;
  mfgDate: string;
  location: string;
};

let seq = 0;
const newRow = (l: ReceiptLineOpt, conforming = true, quantity = ""): Row => ({
  key: `r${++seq}`,
  orderLineId: l.id,
  quantity,
  conforming,
  issue: "",
  lot: "",
  serials: "",
  expiryDate: "",
  mfgDate: "",
  location: "",
});

export function ReceiptForm({
  orderId,
  lines,
  warehouses,
  defaultWarehouse,
  today,
}: {
  orderId: number;
  lines: ReceiptLineOpt[];
  warehouses: { code: string; name: string }[];
  defaultWarehouse: string;
  today: string;
}) {
  // Par défaut : tout le restant, conforme. On corrige ce qui manque ou ce qui est abîmé.
  const [rows, setRows] = useState<Row[]>(() => lines.filter((l) => l.remaining > 0).map((l) => newRow(l, true, l.tracking === "serial" ? "" : fmtQty(l.remaining))));
  const set = (key: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const payload = JSON.stringify(rows.map(({ key: _key, ...r }) => r));

  return (
    <ActionForm action={createReceipt.bind(null, orderId)} submitLabel="Valider la réception (entrée en stock)" confirm="Valider la réception ? Les quantités entrent en stock maintenant.">
      <input type="hidden" name="rows" value={payload} />
      <section className="card grid gap-4 p-6 sm:grid-cols-2 xl:grid-cols-4">
        <SelectField name="warehouse" label="Dépôt de réception" options={warehouses.map((w) => ({ value: w.code, label: w.name }))} defaultValue={defaultWarehouse} required />
        <Field name="receivedDate" label="Date de réception" type="date" defaultValue={today} max={today} required />
        <Field name="deliveryNote" label="N° du bon de livraison" placeholder="BL du fournisseur ou du transporteur" />
        <div className="sm:col-span-2 xl:col-span-4">
          <TextAreaField name="comment" label="Commentaire" rows={2} maxLength={2000} />
        </div>
      </section>

      {lines.map((l) => {
        const mine = rows.filter((r) => r.orderLineId === l.id);
        return (
          <section key={l.id} className="card mt-2 p-5">
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <p>
                <span className="text-text-3">Ligne {l.position} · </span>
                <span className="font-mono text-sm">{l.ref}</span> {l.designation}
              </p>
              <p className="text-sm text-text-2">
                Reste à recevoir : <strong>{fmtQty(l.remaining)}</strong> {l.unit}
                {l.tracking === "lot" && " · suivi par lot"}
                {l.tracking === "serial" && " · suivi par n° de série"}
                {l.expiryManaged && " · date d'expiration obligatoire"}
              </p>
            </div>
            {l.remaining <= 0 && <p className="text-sm text-text-3">Ligne entièrement reçue.</p>}
            {mine.map((r) => (
              <div key={r.key} className={`mb-3 grid items-end gap-3 rounded-lg border p-3 sm:grid-cols-2 xl:grid-cols-6 ${r.conforming ? "border-line" : "border-err/60"}`}>
                {l.tracking === "serial" ? (
                  <label className="field sm:col-span-2">
                    <span>N° de série reçus (un par ligne)</span>
                    <textarea className="input" rows={2} value={r.serials} onChange={(e) => set(r.key, { serials: e.target.value })} aria-label={`Numéros de série ligne ${l.position}`} />
                  </label>
                ) : (
                  <label className="field">
                    <span>Quantité reçue</span>
                    <input className="input" inputMode="decimal" value={r.quantity} onChange={(e) => set(r.key, { quantity: e.target.value })} aria-label={`Quantité ligne ${l.position}`} />
                  </label>
                )}
                {l.tracking === "lot" && (
                  <label className="field">
                    <span>N° de lot</span>
                    <input className="input" value={r.lot} maxLength={60} onChange={(e) => set(r.key, { lot: e.target.value })} aria-label={`Lot ligne ${l.position}`} />
                  </label>
                )}
                {(l.tracking !== "none" || l.expiryManaged) && (
                  <label className="field">
                    <span>Expiration</span>
                    <input className="input" type="date" value={r.expiryDate} onChange={(e) => set(r.key, { expiryDate: e.target.value })} aria-label={`Expiration ligne ${l.position}`} />
                  </label>
                )}
                {l.tracking !== "none" && (
                  <label className="field">
                    <span>Fabrication</span>
                    <input className="input" type="date" value={r.mfgDate} onChange={(e) => set(r.key, { mfgDate: e.target.value })} />
                  </label>
                )}
                <label className="field">
                  <span>Contrôle</span>
                  <select className="input" value={r.conforming ? "ok" : "ko"} onChange={(e) => set(r.key, { conforming: e.target.value === "ok" })} aria-label={`Contrôle ligne ${l.position}`}>
                    <option value="ok">Conforme</option>
                    <option value="ko">Non conforme → Quarantaine</option>
                  </select>
                </label>
                {r.conforming ? (
                  <label className="field">
                    <span>Emplacement</span>
                    <input className="input" value={r.location} maxLength={80} onChange={(e) => set(r.key, { location: e.target.value })} />
                  </label>
                ) : (
                  <label className="field sm:col-span-2">
                    <span>Motif de non-conformité</span>
                    <input className="input" value={r.issue} maxLength={300} placeholder="emballage abîmé, date courte, mauvaise référence…" onChange={(e) => set(r.key, { issue: e.target.value })} aria-label={`Motif ligne ${l.position}`} />
                  </label>
                )}
                <button type="button" className="btn btn-ghost" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}>
                  Retirer
                </button>
              </div>
            ))}
            {l.remaining > 0 && (
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn btn-ghost" onClick={() => setRows((rs) => [...rs, newRow(l)])}>
                  Ajouter un lot
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => setRows((rs) => [...rs, newRow(l, false)])}>
                  Ajouter une quantité non conforme
                </button>
              </div>
            )}
          </section>
        );
      })}
    </ActionForm>
  );
}
