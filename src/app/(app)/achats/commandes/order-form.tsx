"use client";
import { useMemo, useState } from "react";
import { ActionForm, Field, SelectField, TextAreaField } from "@/components/action-form";
import { formatMoney, lineHt, orderTotals } from "@/lib/purchase";
import { saveOrder } from "./actions";

export type SupplierOpt = { id: string; label: string; currency: string; country: string; docLanguage: string; paymentTerms: string };
export type ProductOpt = { id: string; label: string; purchasePrice: number | null; taxRate: number; tracking: string };
export type OrderValues = {
  supplierId: string;
  orderDate: string;
  expectedDate: string;
  currency: string;
  exchangeRate: string;
  shippingCost: string;
  shippingTaxRate: string;
  deliveryWarehouse: string;
  docLanguage: string;
  paymentTerms: string;
  notes: string;
  lines: Line[];
};
export type Line = { key: string; productId: string; supplierRef: string; quantity: string; unitPrice: string; discountPct: string; taxRate: string };

const n = (v: string) => {
  const x = Number(v.replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(x) ? x : 0;
};
let seq = 0;
const blank = (taxRate = "0"): Line => ({ key: `n${++seq}`, productId: "", supplierRef: "", quantity: "1", unitPrice: "", discountPct: "0", taxRate });

export function OrderForm({
  id,
  initial,
  suppliers,
  products,
  currencies,
  rates,
  taxRates,
  warehouses,
}: {
  id: number | null;
  initial: OrderValues;
  suppliers: SupplierOpt[];
  products: ProductOpt[];
  currencies: string[];
  /** Dernier taux connu par devise (MAD pour 1 unité). */
  rates: Record<string, { rate: number; day: string }>;
  taxRates: number[];
  warehouses: { code: string; name: string }[];
}) {
  const [supplierId, setSupplierId] = useState(initial.supplierId);
  const [currency, setCurrency] = useState(initial.currency);
  const [rate, setRate] = useState(initial.exchangeRate);
  const [docLanguage, setDocLanguage] = useState(initial.docLanguage);
  const [paymentTerms, setPaymentTerms] = useState(initial.paymentTerms);
  const [shipping, setShipping] = useState(initial.shippingCost);
  const [shippingTax, setShippingTax] = useState(initial.shippingTaxRate);
  const [lines, setLines] = useState<Line[]>(initial.lines.length ? initial.lines : [blank()]);
  const supplier = suppliers.find((x) => x.id === supplierId);
  const local = supplier?.country === "MA";
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const taxChoices = [...new Set([0, ...taxRates])].sort((a, b) => b - a).map((r) => ({ value: String(r), label: r ? `${r} %` : "0 % (import, exonéré)" }));

  const applyCurrency = (c: string) => {
    setCurrency(c);
    setRate(c === "MAD" ? "1" : rates[c] ? String(rates[c].rate) : "");
  };
  const update = (key: string, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const pickProduct = (key: string, productId: string) => {
    const p = byId.get(productId);
    // Prix d'achat de la fiche (en MAD) proposé seulement pour une commande en dirhams.
    update(key, {
      productId,
      unitPrice: p?.purchasePrice != null && currency === "MAD" ? String(p.purchasePrice) : "",
      taxRate: String(local && p ? p.taxRate : 0),
    });
  };

  const numeric = lines.map((l) => ({ quantity: n(l.quantity), unitPrice: n(l.unitPrice), discountPct: n(l.discountPct), taxRate: n(l.taxRate) }));
  const totals = orderTotals(numeric, n(shipping), n(shippingTax), currency === "MAD" ? 1 : n(rate));
  const payload = JSON.stringify(
    lines.filter((l) => l.productId || l.unitPrice).map(({ productId, supplierRef, quantity, unitPrice, discountPct, taxRate }) => ({ productId, supplierRef, quantity, unitPrice, discountPct, taxRate })),
  );

  return (
    <ActionForm action={saveOrder.bind(null, id)} submitLabel={id ? "Enregistrer la commande" : "Créer la commande (brouillon)"}>
      <input type="hidden" name="lines" value={payload} />
      <section className="card grid gap-4 p-6 sm:grid-cols-2 xl:grid-cols-3">
        <label className="field sm:col-span-2 xl:col-span-1">
          <span>Fournisseur</span>
          <select
            name="supplierId"
            className="input"
            required
            value={supplierId}
            onChange={(e) => {
              const sup = suppliers.find((x) => x.id === e.target.value);
              setSupplierId(e.target.value);
              if (sup) {
                applyCurrency(sup.currency);
                setDocLanguage(sup.docLanguage);
                setPaymentTerms(sup.paymentTerms);
              }
            }}
          >
            <option value="">— Choisir —</option>
            {suppliers.map((x) => (
              <option key={x.id} value={x.id}>
                {x.label}
              </option>
            ))}
          </select>
        </label>
        <Field name="orderDate" label="Date de commande" type="date" defaultValue={initial.orderDate} required />
        <Field name="expectedDate" label="Livraison prévue" type="date" defaultValue={initial.expectedDate} />
        <label className="field">
          <span>Devise</span>
          <select name="currency" className="input" value={currency} onChange={(e) => applyCurrency(e.target.value)}>
            {currencies.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Taux de change (MAD pour 1 {currency})</span>
          <input name="exchangeRate" className="input" inputMode="decimal" value={currency === "MAD" ? "1" : rate} readOnly={currency === "MAD"} onChange={(e) => setRate(e.target.value)} />
          <small className="text-xs text-text-3">
            {currency === "MAD" ? "Commande en dirhams." : rates[currency] ? `Dernier taux saisi : ${rates[currency].rate} au ${rates[currency].day}.` : "Aucun taux saisi : renseignez-le ou ajoutez-le dans Paramètres."}
          </small>
        </label>
        <SelectField name="deliveryWarehouse" label="Dépôt de livraison" options={warehouses.map((w) => ({ value: w.code, label: w.name }))} defaultValue={initial.deliveryWarehouse} empty="— Non précisé —" />
        <label className="field">
          <span>Langue du bon de commande</span>
          <select name="docLanguage" className="input" value={docLanguage} onChange={(e) => setDocLanguage(e.target.value)}>
            <option value="fr">Français</option>
            <option value="en">Anglais</option>
          </select>
        </label>
        <label className="field sm:col-span-2">
          <span>Conditions de paiement</span>
          <input name="paymentTerms" className="input" value={paymentTerms} onChange={(e) => setPaymentTerms(e.target.value)} maxLength={300} />
        </label>
      </section>

      <section className="card mt-2 overflow-x-auto p-4">
        <table className="table min-w-[900px]">
          <thead>
            <tr>
              <th className="w-[34%]">Produit</th>
              <th>Réf. fournisseur</th>
              <th className="text-right">Quantité</th>
              <th className="text-right">Prix unitaire HT ({currency})</th>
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
                  <select className="input" aria-label={`Produit ligne ${i + 1}`} value={l.productId} onChange={(e) => pickProduct(l.key, e.target.value)}>
                    <option value="">— Choisir —</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <input className="input" aria-label={`Référence fournisseur ligne ${i + 1}`} value={l.supplierRef} maxLength={80} onChange={(e) => update(l.key, { supplierRef: e.target.value })} />
                </td>
                <td>
                  <input className="input w-24 text-right" aria-label={`Quantité ligne ${i + 1}`} inputMode="decimal" value={l.quantity} onChange={(e) => update(l.key, { quantity: e.target.value })} />
                </td>
                <td>
                  <input className="input w-32 text-right" aria-label={`Prix ligne ${i + 1}`} inputMode="decimal" value={l.unitPrice} onChange={(e) => update(l.key, { unitPrice: e.target.value })} />
                </td>
                <td>
                  <input className="input w-20 text-right" aria-label={`Remise ligne ${i + 1}`} inputMode="decimal" value={l.discountPct} onChange={(e) => update(l.key, { discountPct: e.target.value })} />
                </td>
                <td>
                  <select className="input" aria-label={`TVA ligne ${i + 1}`} value={l.taxRate} onChange={(e) => update(l.key, { taxRate: e.target.value })}>
                    {taxChoices.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="whitespace-nowrap text-right">{formatMoney(lineHt(numeric[i]), currency)}</td>
                <td>
                  <button type="button" className="btn btn-ghost" aria-label={`Retirer la ligne ${i + 1}`} disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
                    ×
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <button type="button" className="btn btn-ghost mt-3" onClick={() => setLines((ls) => [...ls, blank()])}>
          Ajouter une ligne
        </button>
        {!local && supplier && <p className="mt-2 text-xs text-text-3">Fournisseur étranger : TVA à 0 % par défaut (la TVA à l&apos;import est payée en douane).</p>}
      </section>

      <section className="mt-2 grid gap-6 lg:grid-cols-2">
        <div className="card grid gap-4 p-6 sm:grid-cols-2">
          <label className="field">
            <span>Frais de transport HT ({currency})</span>
            <input name="shippingCost" className="input" inputMode="decimal" value={shipping} onChange={(e) => setShipping(e.target.value)} />
          </label>
          <label className="field">
            <span>TVA sur le transport</span>
            <select name="shippingTaxRate" className="input" value={shippingTax} onChange={(e) => setShippingTax(e.target.value)}>
              {taxChoices.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          <div className="sm:col-span-2">
            <TextAreaField name="notes" label="Notes (imprimées sur le bon)" defaultValue={initial.notes} rows={3} maxLength={3000} />
          </div>
        </div>
        <dl className="card grid grid-cols-[1fr_auto] gap-x-6 gap-y-2 p-6 text-sm">
          <dt className="text-text-2">Total HT</dt>
          <dd className="text-right">{formatMoney(totals.ht, currency)}</dd>
          {totals.taxes.map((t) => (
            <div key={t.rate} className="contents">
              <dt className="text-text-2">
                TVA {t.rate} % sur {formatMoney(t.base, currency)}
              </dt>
              <dd className="text-right">{formatMoney(t.tax, currency)}</dd>
            </div>
          ))}
          <dt className="font-medium">Total TTC</dt>
          <dd className="text-right font-medium">{formatMoney(totals.ttc, currency)}</dd>
          {currency !== "MAD" && (
            <>
              <dt className="text-text-3">Total HT en dirhams</dt>
              <dd className="text-right text-text-3">{formatMoney(totals.htMad, "MAD")}</dd>
            </>
          )}
        </dl>
      </section>
    </ActionForm>
  );
}
