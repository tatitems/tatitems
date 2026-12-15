"use client";
import { useMemo, useState } from "react";
import { ActionForm, Field, TextAreaField } from "@/components/action-form";
import { formatMoney } from "@/lib/purchase";
import { creditAlert, lineHt, maxDiscountOf, quoteTotals } from "@/lib/quote";
import { saveQuote } from "./actions";
import { saveOrder } from "../commandes/actions";

export type CustomerOpt = { id: string; label: string; discount: number; paymentTerms: string; creditLimit: number | null };
export type ProductOpt = { id: string; label: string; salePrice: number | null; taxRate: number; customMade: boolean };
export type Line = { key: string; productId: string; quantity: string; unitPrice: string; discountPct: string; taxRate: string };
export type QuoteValues = { customerId: string; quoteDate: string; validUntil: string; paymentTerms: string; deliveryTerms: string; notes: string; lines: Line[]; kind?: string; caseRef?: string; depositPct?: string };

const n = (v: string) => {
  const x = Number(v.replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(x) ? x : 0;
};
let seq = 0;
const blank = (discount = "0"): Line => ({ key: `n${++seq}`, productId: "", quantity: "1", unitPrice: "", discountPct: discount, taxRate: "20" });

export function QuoteForm({
  id,
  initial,
  customers,
  products,
  taxRates,
  maxDiscountLimit,
  mode = "quote",
}: {
  id: number | null;
  initial: QuoteValues;
  customers: CustomerOpt[];
  products: ProductOpt[];
  taxRates: number[];
  maxDiscountLimit: number;
  /** quote : devis ; order : commande client (standard ou sur mesure). */
  mode?: "quote" | "order";
}) {
  const order = mode === "order";
  const [kind, setKind] = useState(initial.kind ?? "standard");
  const [customerId, setCustomerId] = useState(initial.customerId);
  const [paymentTerms, setPaymentTerms] = useState(initial.paymentTerms);
  const [lines, setLines] = useState<Line[]>(initial.lines.length ? initial.lines : [blank()]);
  const customer = customers.find((c) => c.id === customerId);
  const choices = useMemo(() => (order ? products.filter((p) => p.customMade === (kind === "custom")) : products), [order, kind, products]);
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const taxChoices = [...new Set([0, 20, ...taxRates])].sort((a, b) => b - a);

  const update = (key: string, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  // Le prix de base du catalogue et la remise du client sont proposés ; le commercial peut les modifier.
  const pick = (key: string, productId: string) => {
    const p = byId.get(productId);
    update(key, { productId, unitPrice: p?.salePrice != null ? String(p.salePrice) : "", taxRate: String(p?.taxRate ?? 20), discountPct: String(customer?.discount ?? 0) });
  };
  const numeric = lines.map((l) => ({ quantity: n(l.quantity), unitPrice: n(l.unitPrice), discountPct: n(l.discountPct), taxRate: n(l.taxRate) }));
  const totals = quoteTotals(numeric);
  const maxDisc = maxDiscountOf(numeric);
  const alert = customer ? creditAlert(customer.creditLimit, 0, totals.ttc) : null;
  const payload = JSON.stringify(lines.filter((l) => l.productId || l.unitPrice).map(({ productId, quantity, unitPrice, discountPct, taxRate }) => ({ productId, quantity, unitPrice, discountPct, taxRate })));

  return (
    <ActionForm action={order ? saveOrder.bind(null, id) : saveQuote.bind(null, id)} submitLabel={order ? (id ? "Enregistrer la commande" : "Créer la commande (brouillon)") : id ? "Enregistrer le devis" : "Créer le devis (brouillon)"}>
      <input type="hidden" name="lines" value={payload} />
      <section className="card grid gap-4 p-6 sm:grid-cols-2 xl:grid-cols-3">
        <label className="field sm:col-span-2 xl:col-span-1">
          <span>Client</span>
          <select
            name="customerId"
            className="input"
            required
            value={customerId}
            onChange={(e) => {
              const c = customers.find((x) => x.id === e.target.value);
              setCustomerId(e.target.value);
              if (c) setPaymentTerms(c.paymentTerms);
            }}
          >
            <option value="">— Choisir —</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
          {customer && <small className="text-xs text-text-3">Remise du client : {customer.discount} %.</small>}
        </label>
        {order ? (
          <>
            <Field name="orderDate" label="Date de commande" type="date" defaultValue={initial.quoteDate} required />
            <Field name="expectedDate" label="Livraison souhaitée" type="date" defaultValue={initial.validUntil} />
            <label className="field">
              <span>Type de commande</span>
              <select name="kind" className="input" value={kind} onChange={(e) => { setKind(e.target.value); setLines([blank(String(customer?.discount ?? 0))]); }} disabled={id !== null}>
                <option value="standard">Produits en stock</option>
                <option value="custom">Implant sur mesure (CPMH)</option>
              </select>
              {id !== null && <input type="hidden" name="kind" value={kind} />}
            </label>
            {kind === "custom" && (
              <>
                <Field name="caseRef" label="Référence de cas du praticien" defaultValue={initial.caseRef} maxLength={80} hint="Aucune donnée de patient." />
                <Field name="depositPct" label="Acompte (%)" defaultValue={initial.depositPct} inputMode="decimal" />
              </>
            )}
          </>
        ) : (
          <>
            <Field name="quoteDate" label="Date du devis" type="date" defaultValue={initial.quoteDate} required />
            <Field name="validUntil" label="Valable jusqu'au" type="date" defaultValue={initial.validUntil} required />
          </>
        )}
        <label className="field sm:col-span-2">
          <span>Conditions de paiement</span>
          <input name="paymentTerms" className="input" value={paymentTerms} onChange={(e) => setPaymentTerms(e.target.value)} maxLength={300} />
        </label>
        <Field name="deliveryTerms" label="Conditions de livraison" defaultValue={initial.deliveryTerms} maxLength={300} placeholder="ex. livraison sous 7 jours, départ dépôt Rabat" />
      </section>

      <section className="card mt-2 overflow-x-auto p-4">
        <table className="table min-w-[860px]">
          <thead>
            <tr>
              <th className="w-[38%]">Produit</th>
              <th className="text-right">Quantité</th>
              <th className="text-right">Prix unitaire HT</th>
              <th className="text-right">Remise %</th>
              <th>TVA</th>
              <th className="text-right">Total HT</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={l.key}>
                <td>
                  <select className="input" aria-label={`Produit ligne ${i + 1}`} value={l.productId} onChange={(e) => pick(l.key, e.target.value)}>
                    <option value="">— Choisir —</option>
                    {choices.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <input className="input w-24 text-right" aria-label={`Quantité ligne ${i + 1}`} inputMode="decimal" value={l.quantity} onChange={(e) => update(l.key, { quantity: e.target.value })} />
                </td>
                <td>
                  <input className="input w-32 text-right" aria-label={`Prix ligne ${i + 1}`} inputMode="decimal" value={l.unitPrice} onChange={(e) => update(l.key, { unitPrice: e.target.value })} />
                </td>
                <td>
                  <input className={`input w-20 text-right ${n(l.discountPct) > maxDiscountLimit ? "border-err" : ""}`} aria-label={`Remise ligne ${i + 1}`} inputMode="decimal" value={l.discountPct} onChange={(e) => update(l.key, { discountPct: e.target.value })} />
                </td>
                <td>
                  <select className="input" aria-label={`TVA ligne ${i + 1}`} value={l.taxRate} onChange={(e) => update(l.key, { taxRate: e.target.value })}>
                    {taxChoices.map((r) => (
                      <option key={r} value={String(r)}>
                        {r} %
                      </option>
                    ))}
                  </select>
                </td>
                <td className="whitespace-nowrap text-right">{formatMoney(lineHt(numeric[i]), "MAD")}</td>
                <td>
                  <button type="button" className="btn btn-ghost" aria-label={`Retirer la ligne ${i + 1}`} disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
                    ×
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <button type="button" className="btn btn-ghost mt-3" onClick={() => setLines((ls) => [...ls, blank(String(customer?.discount ?? 0))])}>
          Ajouter une ligne
        </button>
        {maxDisc > maxDiscountLimit && <p className="mt-2 text-sm text-err">Remise de {maxDisc} % : au-delà de {maxDiscountLimit} %, ce devis devra être validé par la direction.</p>}
      </section>

      <section className="mt-2 grid gap-6 lg:grid-cols-2">
        <div className="card p-6">
          <TextAreaField name="notes" label="Notes (imprimées sur le document)" defaultValue={initial.notes} rows={3} maxLength={3000} />
        </div>
        <dl className="card grid grid-cols-[1fr_auto] gap-x-6 gap-y-2 p-6 text-sm">
          <dt className="text-text-2">Total HT</dt>
          <dd className="text-right">{formatMoney(totals.ht, "MAD")}</dd>
          {totals.taxes.map((t) => (
            <div key={t.rate} className="contents">
              <dt className="text-text-2">
                TVA {t.rate} % sur {formatMoney(t.base, "MAD")}
              </dt>
              <dd className="text-right">{formatMoney(t.tax, "MAD")}</dd>
            </div>
          ))}
          <dt className="font-medium">Total TTC</dt>
          <dd className="text-right font-medium">{formatMoney(totals.ttc, "MAD")}</dd>
          {alert && (
            <p className="col-span-2 text-sm text-err">
              Ce devis dépasse le plafond de crédit du client ({formatMoney(alert.limit, "MAD")}).
            </p>
          )}
        </dl>
      </section>
    </ActionForm>
  );
}
