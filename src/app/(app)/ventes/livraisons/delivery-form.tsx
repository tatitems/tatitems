"use client";
import { useState } from "react";
import { ActionForm, Field, TextAreaField } from "@/components/action-form";
import { planReservation } from "@/lib/sales-order";
import { saveDelivery } from "./actions";

export type Candidate = { balanceId: number; label: string; expiry: string | null; available: number };
export type Component = { productId: string; ref: string; perUnit: number; candidates: Candidate[] };
export type LineOpt = { orderLineId: number; ref: string; designation: string; remaining: number; unit: string; components: Component[] };

const n = (v: string) => {
  const x = Number(v.replace(",", "."));
  return Number.isFinite(x) ? x : 0;
};
const r3 = (x: number) => Math.round(x * 1000) / 1000;
const fmt = (x: number) => new Intl.NumberFormat("fr-MA", { maximumFractionDigits: 3 }).format(x);

/** Répartition proposée : lots à péremption la plus proche d'abord. Modifiable ligne par ligne. */
function plan(c: Component, qty: number) {
  const p = planReservation(c.candidates.map((x) => ({ id: x.balanceId, free: x.available, expiry: x.expiry })), r3(qty * c.perUnit));
  return Object.fromEntries(p.allocations.map((a) => [a.balanceId, String(a.qty)]));
}

export function DeliveryForm({ orderId, lines, today }: { orderId: number; lines: LineOpt[]; today: string }) {
  const [qty, setQty] = useState<Record<number, string>>(() => Object.fromEntries(lines.map((l) => [l.orderLineId, String(l.remaining)])));
  const [picks, setPicks] = useState<Record<string, Record<number, string>>>(() => {
    const o: Record<string, Record<number, string>> = {};
    for (const l of lines) for (const c of l.components) o[`${l.orderLineId}|${c.productId}`] = plan(c, l.remaining);
    return o;
  });
  const [touched, setTouched] = useState<Set<string>>(new Set());

  const setLineQty = (l: LineOpt, v: string) => {
    setQty((q) => ({ ...q, [l.orderLineId]: v }));
    setPicks((p) => {
      const next = { ...p };
      for (const c of l.components) {
        const key = `${l.orderLineId}|${c.productId}`;
        if (!touched.has(key)) next[key] = plan(c, n(v));
      }
      return next;
    });
  };
  const setPick = (key: string, balanceId: number, v: string) => {
    setTouched((t) => new Set(t).add(key));
    setPicks((p) => ({ ...p, [key]: { ...p[key], [balanceId]: v } }));
  };

  const items = lines.filter((l) => n(qty[l.orderLineId] ?? "0") > 0).map((l) => ({ orderLineId: l.orderLineId, quantity: n(qty[l.orderLineId]) }));
  const pickList = lines.flatMap((l) =>
    n(qty[l.orderLineId] ?? "0") > 0
      ? l.components.flatMap((c) => Object.entries(picks[`${l.orderLineId}|${c.productId}`] ?? {}).filter(([, v]) => n(v) > 0).map(([b, v]) => ({ orderLineId: l.orderLineId, productId: c.productId, balanceId: Number(b), quantity: n(v) })))
      : [],
  );

  return (
    <ActionForm action={saveDelivery.bind(null, orderId)} submitLabel="Créer le bon et sortir le stock" confirm="Créer le bon de livraison ? Le stock sort immédiatement.">
      <input type="hidden" name="items" value={JSON.stringify(items)} />
      <input type="hidden" name="picks" value={JSON.stringify(pickList)} />
      <section className="card grid gap-4 p-6 sm:grid-cols-3">
        <Field name="date" label="Date de livraison" type="date" defaultValue={today} max={today} required />
        <div className="sm:col-span-2">
          <TextAreaField name="notes" label="Notes (transporteur, remarques)" rows={2} maxLength={1000} />
        </div>
      </section>
      {lines.map((l) => {
        const q = n(qty[l.orderLineId] ?? "0");
        return (
          <section key={l.orderLineId} className="card mt-2 p-5">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="font-mono text-sm">{l.ref}</p>
                <p className="text-xs text-text-3">
                  {l.designation} · reste à livrer {fmt(l.remaining)} {l.unit}
                </p>
              </div>
              <label className="field w-32">
                <span>À livrer</span>
                <input className="input text-right" inputMode="decimal" aria-label={`Quantité à livrer ${l.ref}`} value={qty[l.orderLineId] ?? ""} onChange={(e) => setLineQty(l, e.target.value)} />
              </label>
            </div>
            {q > 0 &&
              l.components.map((c) => {
                const key = `${l.orderLineId}|${c.productId}`;
                const need = r3(q * c.perUnit);
                const chosen = r3(Object.values(picks[key] ?? {}).reduce((a, v) => a + n(v), 0));
                return (
                  <div key={key} className="mt-4">
                    <p className={`mb-2 text-sm ${Math.abs(chosen - need) > 1e-9 ? "text-err" : "text-text-2"}`}>
                      {l.components.length > 1 || c.ref !== l.ref ? `${c.ref} : ` : ""}à prélever {fmt(need)}, choisi {fmt(chosen)}
                    </p>
                    {c.candidates.length === 0 ? (
                      <p className="text-sm text-err">Aucun stock disponible pour ce produit.</p>
                    ) : (
                      <table className="table">
                        <thead>
                          <tr>
                            <th>Dépôt · emplacement · lot ou série</th>
                            <th className="text-right">Disponible</th>
                            <th className="w-32 text-right">Prélever</th>
                          </tr>
                        </thead>
                        <tbody>
                          {c.candidates.map((x) => (
                            <tr key={x.balanceId}>
                              <td>{x.label}</td>
                              <td className="text-right text-text-2">{fmt(x.available)}</td>
                              <td>
                                <input className="input text-right" inputMode="decimal" aria-label={`Prélever ${c.ref} ${x.label}`} value={picks[key]?.[x.balanceId] ?? ""} onChange={(e) => setPick(key, x.balanceId, e.target.value)} />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                );
              })}
            {q > 0 && l.components.length === 0 && <p className="mt-3 text-sm text-text-2">Produit sur mesure : pas de stock à sortir.</p>}
          </section>
        );
      })}
    </ActionForm>
  );
}
