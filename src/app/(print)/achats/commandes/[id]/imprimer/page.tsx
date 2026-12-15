import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requirePermission } from "@/lib/authz";
import { countryName } from "@/lib/countries";
import { orderTotals } from "@/lib/purchase";
import { PrintButton } from "../../../../print-button";

export const metadata: Metadata = { title: "Bon de commande" };

const T = {
  fr: {
    title: "Bon de commande",
    date: "Date",
    expected: "Livraison souhaitée",
    deliverTo: "Livraison",
    supplier: "Fournisseur",
    ref: "Référence",
    desc: "Désignation",
    qty: "Qté",
    price: "Prix unitaire HT",
    disc: "Remise",
    total: "Total HT",
    shipping: "Frais de transport HT",
    ht: "Total HT",
    vat: "TVA",
    ttc: "Total TTC",
    terms: "Conditions de paiement",
    notes: "Notes",
    print: "Imprimer ou enregistrer en PDF",
    ice: "ICE",
    taxId: "IF",
    rc: "RC",
    yourRef: "Réf. fournisseur",
    colon: " : ",
  },
  en: {
    title: "Purchase order",
    date: "Date",
    expected: "Requested delivery",
    deliverTo: "Deliver to",
    supplier: "Supplier",
    ref: "Reference",
    desc: "Description",
    qty: "Qty",
    price: "Unit price (excl. tax)",
    disc: "Discount",
    total: "Total (excl. tax)",
    shipping: "Freight (excl. tax)",
    ht: "Total excl. tax",
    vat: "VAT",
    ttc: "Total incl. tax",
    terms: "Payment terms",
    notes: "Notes",
    print: "Print or save as PDF",
    ice: "ICE",
    taxId: "Tax ID",
    rc: "Trade register",
    yourRef: "Your ref.",
    colon: ": ",
  },
};

export default async function PrintOrderPage({ params }: PageProps<"/achats/commandes/[id]/imprimer">) {
  const me = await requirePermission("purchases", "view");
  // Le bon porte les prix d'achat : réservé aux personnes autorisées à voir les coûts.
  if (!me.permissions.has("special:costs")) notFound();
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const [row] = await db
    .select({ po: schema.purchaseOrder, sup: schema.supplier, wh: schema.warehouse.name })
    .from(schema.purchaseOrder)
    .innerJoin(schema.supplier, eq(schema.supplier.id, schema.purchaseOrder.supplierId))
    .leftJoin(schema.warehouse, eq(schema.warehouse.code, schema.purchaseOrder.deliveryWarehouse))
    .where(eq(schema.purchaseOrder.id, id));
  if (!row) notFound();
  const { po, sup } = row;
  const lang = po.docLanguage === "en" ? "en" : "fr";
  const t = T[lang];
  const [co] = await db.select().from(schema.companySettings).limit(1);
  const lines = await db
    .select({ l: schema.purchaseOrderLine, ref: schema.product.reference, mref: schema.product.manufacturerRef })
    .from(schema.purchaseOrderLine)
    .innerJoin(schema.product, eq(schema.product.id, schema.purchaseOrderLine.productId))
    .where(eq(schema.purchaseOrderLine.orderId, id))
    .orderBy(asc(schema.purchaseOrderLine.position));
  const totals = orderTotals(
    lines.map(({ l }) => ({ quantity: Number(l.quantity), unitPrice: Number(l.unitPrice), discountPct: Number(l.discountPct), taxRate: Number(l.taxRate) })),
    Number(po.shippingCost),
    Number(po.shippingTaxRate),
    Number(po.exchangeRate),
  );
  const locale = lang === "en" ? "en-GB" : "fr-MA";
  const money = (v: number | string) => `${new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(v))} ${po.currency}`;
  const qty = (v: string) => new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(Number(v));
  const date = (d: string) => new Intl.DateTimeFormat(locale, { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(`${d}T00:00:00Z`));
  const country = new Intl.DisplayNames([lang], { type: "region" }).of(sup.country) ?? countryName(sup.country);

  return (
    <div className="mx-auto max-w-[820px] p-10 text-[13px] leading-relaxed print:p-0">
      <div className="mb-6 flex justify-end print:hidden">
        <PrintButton label={t.print} />
      </div>
      <header className="flex items-start justify-between gap-8 border-b border-[#ccc] pb-6">
        <div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/tati-tati-light.webp" alt="TATI" className="mb-3 h-12 w-auto" />
          <p className="font-semibold">{co?.legalName ?? "TATI"}</p>
          {co?.address && <p className="whitespace-pre-line">{co.address}</p>}
          <p>{co?.city}</p>
          {co?.phone && <p>{co.phone}</p>}
          {co?.email && <p>{co.email}</p>}
          <p className="mt-1 text-[11px] text-[#555]">
            {[co?.ice && `${t.ice} ${co.ice}`, co?.taxId && `${t.taxId} ${co.taxId}`, co?.tradeRegister && `${t.rc} ${co.tradeRegister}`].filter(Boolean).join(" · ")}
          </p>
        </div>
        <div className="text-right">
          <h1 className="text-2xl font-semibold">{t.title}</h1>
          <p className="mt-1 font-mono text-base">{po.number}</p>
          <p className="mt-3">
            {t.date}{t.colon}{date(po.orderDate)}
          </p>
          {po.expectedDate && (
            <p>
              {t.expected}{t.colon}{date(po.expectedDate)}
            </p>
          )}
        </div>
      </header>

      <section className="mt-6 grid grid-cols-2 gap-8">
        <div>
          <p className="text-[11px] uppercase tracking-wide text-[#666]">{t.supplier}</p>
          <p className="font-semibold">{sup.legalName || sup.tradeName}</p>
          {sup.address && <p className="whitespace-pre-line">{sup.address}</p>}
          <p>{[sup.city, country].filter(Boolean).join(", ")}</p>
          {sup.contactName && <p>{sup.contactName}</p>}
          {(sup.contactEmail || sup.email) && <p>{sup.contactEmail || sup.email}</p>}
        </div>
        {row.wh && (
          <div>
            <p className="text-[11px] uppercase tracking-wide text-[#666]">{t.deliverTo}</p>
            <p className="font-semibold">{co?.legalName ?? "TATI"}</p>
            <p>{row.wh}</p>
            <p>{co?.city}</p>
          </div>
        )}
      </section>

      <table className="mt-8 w-full border-collapse">
        <thead>
          <tr className="border-b-2 border-[#333] text-left text-[11px] uppercase tracking-wide">
            <th className="py-2 pr-2">{t.ref}</th>
            <th className="py-2 pr-2">{t.desc}</th>
            <th className="py-2 pr-2 text-right">{t.qty}</th>
            <th className="py-2 pr-2 text-right">{t.price}</th>
            <th className="py-2 pr-2 text-right">{t.disc}</th>
            <th className="py-2 text-right">{t.total}</th>
          </tr>
        </thead>
        <tbody>
          {lines.map(({ l, ref, mref }) => (
            <tr key={l.id} className="border-b border-[#ddd] align-top">
              <td className="py-2 pr-2 font-mono text-[12px]">{l.supplierRef || mref || ref}</td>
              <td className="py-2 pr-2">
                {l.designation}
                {(l.supplierRef || mref) && <span className="block text-[11px] text-[#666]">TATI : {ref}</span>}
              </td>
              <td className="py-2 pr-2 text-right">{qty(l.quantity)}</td>
              <td className="py-2 pr-2 text-right whitespace-nowrap">{money(l.unitPrice)}</td>
              <td className="py-2 pr-2 text-right">{Number(l.discountPct) ? `${Number(l.discountPct)} %` : ""}</td>
              <td className="py-2 text-right whitespace-nowrap">{money(l.lineHt)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="mt-6 flex justify-end">
        <table className="w-[320px]">
          <tbody>
            {Number(po.shippingCost) > 0 && (
              <tr>
                <td className="py-1">{t.shipping}</td>
                <td className="py-1 text-right">{money(po.shippingCost)}</td>
              </tr>
            )}
            <tr>
              <td className="py-1">{t.ht}</td>
              <td className="py-1 text-right">{money(totals.ht)}</td>
            </tr>
            {totals.taxes.map((x) => (
              <tr key={x.rate}>
                <td className="py-1">
                  {t.vat} {x.rate} %
                </td>
                <td className="py-1 text-right">{money(x.tax)}</td>
              </tr>
            ))}
            <tr className="border-t-2 border-[#333] font-semibold">
              <td className="py-2">{t.ttc}</td>
              <td className="py-2 text-right">{money(totals.ttc)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      {(po.paymentTerms || po.notes) && (
        <section className="mt-8 space-y-3">
          {po.paymentTerms && (
            <p>
              <span className="font-semibold">{t.terms}{t.colon}</span>
              {po.paymentTerms}
            </p>
          )}
          {po.notes && (
            <p className="whitespace-pre-line">
              <span className="font-semibold">{t.notes}{t.colon}</span>
              {po.notes}
            </p>
          )}
        </section>
      )}
    </div>
  );
}
