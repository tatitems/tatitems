"use client";
import { useState } from "react";
import { ActionForm, Field, TextAreaField } from "@/components/action-form";
import { formatMoney, orderTotals } from "@/lib/purchase";
import { fmtQty } from "@/lib/stock-types";
import { createInvoiceAction } from "./actions";

export type InvoiceLineOpt = {
  id: number;
  position: number;
  ref: string;
  designation: string;
  ordered: number;
  received: number;
  invoiced: number;
  unitPrice: number;
  discountPct: number;
  taxRate: number;
};
type Row = { orderLineId: number; quantity: string; unitPrice: string; discountPct: string; taxRate: string };

const n = (v: string) => {
  const x = Number(v.replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(x) ? x : 0;
};
const str = (x: number) => String(Math.round(x * 10000) / 10000);

export function InvoiceForm({
  orderId,
  currency,
  lines,
  shippingLeft,
  shippingTaxRate,
  rate,
  today,
}: {
  orderId: number;
  currency: string;
  lines: InvoiceLineOpt[];
  shippingLeft: number;
  shippingTaxRate: number;
  rate: number | null;
  today: string;
}) {
  // Par défaut : ce qui est reçu et pas encore facturé, aux conditions de la commande.
  const [rows, setRows] = useState<Row[]>(() =>
    lines.map((l) => ({
      orderLineId: l.id,
      quantity: str(Math.max(0, l.received - l.invoiced)),
      unitPrice: str(l.unitPrice),
      discountPct: str(l.discountPct),
      taxRate: str(l.taxRate),
    })),
  );
  const [shipping, setShipping] = useState(str(shippingLeft));
  const [shipTax, setShipTax] = useState(str(shippingTaxRate));
  const [fx, setFx] = useState(rate == null ? "" : str(rate));
  const set = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const parsed = rows.map((r) => ({ quantity: n(r.quantity), unitPrice: n(r.unitPrice), discountPct: n(r.discountPct), taxRate: n(r.taxRate) }));
  const t = orderTotals(
    parsed.filter((p) => p.quantity > 0),
    n(shipping),
    n(shipTax),
    n(fx),
  );
  const payload = JSON.stringify(rows);

  return (
    <ActionForm action={createInvoiceAction.bind(null, orderId)} submitLabel="Enregistrer la facture" confirm="Enregistrer cette facture fournisseur ?">
      <input type="hidden" name="lines" value={payload} />
      <input type="hidden" name="shippingCost" value={shipping} />
      <input type="hidden" name="shippingTaxRate" value={shipTax} />
      <section className="card grid gap-4 p-6 sm:grid-cols-2 xl:grid-cols-4">
        <Field name="supplierRef" label="N° de facture du fournisseur" required maxLength={60} />
        <Field name="invoiceDate" label="Date de facture" type="date" defaultValue={today} max={today} required />
        <Field name="dueDate" label="Échéance" type="date" />
        {currency === "MAD" ? (
          <input type="hidden" name="exchangeRate" value="1" />
        ) : (
          <label className="field">
            <span>Taux 1 {currency} en MAD (jour de la facture)</span>
            <input className="input" name="exchangeRate" inputMode="decimal" value={fx} onChange={(e) => setFx(e.target.value)} required />
          </label>
        )}
        <label className="field sm:col-span-2">
          <span>Facture scannée (PDF ou image, 10 Mo au plus)</span>
          <input type="file" name="file" accept="application/pdf,image/jpeg,image/png,image/webp" className="text-sm" />
        </label>
        <div className="sm:col-span-2">
          <TextAreaField name="notes" label="Note" rows={2} maxLength={2000} />
        </div>
      </section>

      <section className="card mt-2 overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>Ligne</th>
              <th>Produit</th>
              <th className="text-right">Commandé</th>
              <th className="text-right">Reçu</th>
              <th className="text-right">Déjà facturé</th>
              <th>Qté facturée</th>
              <th>Prix unitaire ({currency})</th>
              <th>Remise %</th>
              <th>TVA %</th>
              <th className="text-right">Total HT</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => {
              const r = rows[i];
              const p = parsed[i];
              const priceGap = Math.abs(p.unitPrice * (1 - p.discountPct / 100) - l.unitPrice * (1 - l.discountPct / 100)) > 0.005 || p.taxRate !== l.taxRate;
              const qtyGap = l.invoiced + p.quantity > l.received + 0.0005;
              return (
                <tr key={l.id}>
                  <td className="text-text-3">{l.position}</td>
                  <td>
                    <span className="font-mono text-sm">{l.ref}</span>
                    <span className="block text-xs text-text-3">{l.designation}</span>
                  </td>
                  <td className="text-right">{fmtQty(l.ordered)}</td>
                  <td className="text-right">{fmtQty(l.received)}</td>
                  <td className="text-right text-text-2">{fmtQty(l.invoiced)}</td>
                  <td>
                    <input className={`input w-24 ${qtyGap ? "border-err" : ""}`} inputMode="decimal" value={r.quantity} onChange={(e) => set(i, { quantity: e.target.value })} aria-label={`Quantité facturée ligne ${l.position}`} />
                  </td>
                  <td>
                    <input className={`input w-28 ${priceGap ? "border-err" : ""}`} inputMode="decimal" value={r.unitPrice} onChange={(e) => set(i, { unitPrice: e.target.value })} aria-label={`Prix ligne ${l.position}`} />
                  </td>
                  <td>
                    <input className="input w-20" inputMode="decimal" value={r.discountPct} onChange={(e) => set(i, { discountPct: e.target.value })} aria-label={`Remise ligne ${l.position}`} />
                  </td>
                  <td>
                    <input className="input w-20" inputMode="decimal" value={r.taxRate} onChange={(e) => set(i, { taxRate: e.target.value })} aria-label={`TVA ligne ${l.position}`} />
                  </td>
                  <td className="whitespace-nowrap text-right">{p.quantity > 0 ? formatMoney(p.quantity * p.unitPrice * (1 - p.discountPct / 100), currency) : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="px-4 pb-4 text-xs text-text-3">Une case en rouge signale un écart avec la commande ou la réception : la facture devra être validée avant paiement.</p>
      </section>

      <section className="card mt-2 grid gap-4 p-6 sm:grid-cols-2 xl:grid-cols-4">
        <label className="field">
          <span>Transport facturé ({currency})</span>
          <input className="input" inputMode="decimal" value={shipping} onChange={(e) => setShipping(e.target.value)} aria-label="Transport facturé" />
        </label>
        <label className="field">
          <span>TVA du transport %</span>
          <input className="input" inputMode="decimal" value={shipTax} onChange={(e) => setShipTax(e.target.value)} />
        </label>
        <dl className="text-sm sm:col-span-2">
          <div className="flex justify-between">
            <dt className="text-text-2">Total HT</dt>
            <dd>{formatMoney(t.ht, currency)}</dd>
          </div>
          {t.taxes.map((x) => (
            <div key={x.rate} className="flex justify-between">
              <dt className="text-text-2">TVA {x.rate} %</dt>
              <dd>{formatMoney(x.tax, currency)}</dd>
            </div>
          ))}
          <div className="flex justify-between font-medium">
            <dt>Total TTC</dt>
            <dd>{formatMoney(t.ttc, currency)}</dd>
          </div>
          {currency !== "MAD" && (
            <div className="flex justify-between text-text-2">
              <dt>Soit</dt>
              <dd>{formatMoney(t.ttc * n(fx), "MAD")}</dd>
            </div>
          )}
        </dl>
      </section>
    </ActionForm>
  );
}
