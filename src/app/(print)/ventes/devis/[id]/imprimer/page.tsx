import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requirePermission } from "@/lib/authz";
import { quoteTotals } from "@/lib/quote";
import { PrintButton } from "../../../../print-button";

export const metadata: Metadata = { title: "Devis" };

export default async function PrintQuotePage({ params }: PageProps<"/ventes/devis/[id]/imprimer">) {
  await requirePermission("sales", "view");
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const [row] = await db
    .select({ qt: schema.quote, c: schema.customer })
    .from(schema.quote)
    .innerJoin(schema.customer, eq(schema.customer.id, schema.quote.customerId))
    .where(eq(schema.quote.id, id));
  if (!row) notFound();
  const { qt, c } = row;
  const [co] = await db.select().from(schema.companySettings).limit(1);
  const lines = await db
    .select({ l: schema.quoteLine, ref: schema.product.reference })
    .from(schema.quoteLine)
    .innerJoin(schema.product, eq(schema.product.id, schema.quoteLine.productId))
    .where(eq(schema.quoteLine.quoteId, id))
    .orderBy(asc(schema.quoteLine.position));
  const totals = quoteTotals(lines.map(({ l }) => ({ quantity: Number(l.quantity), unitPrice: Number(l.unitPrice), discountPct: Number(l.discountPct), taxRate: Number(l.taxRate) })));
  const money = (v: number | string) => `${new Intl.NumberFormat("fr-MA", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(v))} MAD`;
  const qty = (v: string) => new Intl.NumberFormat("fr-MA", { maximumFractionDigits: 3 }).format(Number(v));
  const date = (d: string) => new Intl.DateTimeFormat("fr-MA", { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(`${d}T00:00:00Z`));
  const draft = qt.status === "draft" || qt.status === "pending";

  return (
    <div className="mx-auto max-w-[820px] p-10 text-[13px] leading-relaxed print:p-0">
      <div className="mb-6 flex justify-end print:hidden">
        <PrintButton label="Imprimer ou enregistrer en PDF" />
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
          <p className="mt-1 text-[11px] text-[#555]">{[co?.ice && `ICE ${co.ice}`, co?.taxId && `IF ${co.taxId}`, co?.tradeRegister && `RC ${co.tradeRegister}`].filter(Boolean).join(" · ")}</p>
        </div>
        <div className="text-right">
          <h1 className="text-2xl font-semibold">Devis</h1>
          <p className="mt-1 font-mono text-base">
            {qt.number}
            {qt.version > 1 && ` (v${qt.version})`}
          </p>
          {draft && <p className="mt-1 font-semibold text-[#b00]">PROJET, non validé</p>}
          <p className="mt-3">Date : {date(qt.quoteDate)}</p>
          <p>Valable jusqu&apos;au : {date(qt.validUntil)}</p>
        </div>
      </header>

      <section className="mt-6">
        <p className="text-[11px] uppercase tracking-wide text-[#666]">Client</p>
        <p className="font-semibold">{c.name}</p>
        {c.address && <p className="whitespace-pre-line">{c.address}</p>}
        {c.city && <p>{c.city}</p>}
        {c.contactName && <p>À l&apos;attention de {c.contactName}</p>}
        {c.ice && <p className="text-[11px] text-[#555]">ICE {c.ice}</p>}
      </section>

      <table className="mt-8 w-full border-collapse">
        <thead>
          <tr className="border-b-2 border-[#333] text-left text-[11px] uppercase tracking-wide">
            <th className="py-2 pr-2">Référence</th>
            <th className="py-2 pr-2">Désignation</th>
            <th className="py-2 pr-2 text-right">Qté</th>
            <th className="py-2 pr-2 text-right">Prix unitaire HT</th>
            <th className="py-2 pr-2 text-right">Remise</th>
            <th className="py-2 text-right">Total HT</th>
          </tr>
        </thead>
        <tbody>
          {lines.map(({ l, ref }) => (
            <tr key={l.id} className="border-b border-[#ddd] align-top">
              <td className="py-2 pr-2 font-mono text-[12px]">{ref}</td>
              <td className="py-2 pr-2">{l.designation}</td>
              <td className="py-2 pr-2 text-right">{qty(l.quantity)}</td>
              <td className="py-2 pr-2 whitespace-nowrap text-right">{money(l.unitPrice)}</td>
              <td className="py-2 pr-2 text-right">{Number(l.discountPct) ? `${Number(l.discountPct)} %` : ""}</td>
              <td className="py-2 whitespace-nowrap text-right">{money(l.lineHt)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="mt-6 flex justify-end">
        <table className="w-[320px]">
          <tbody>
            <tr>
              <td className="py-1">Total HT</td>
              <td className="py-1 text-right">{money(totals.ht)}</td>
            </tr>
            {totals.taxes.map((x) => (
              <tr key={x.rate}>
                <td className="py-1">TVA {x.rate} %</td>
                <td className="py-1 text-right">{money(x.tax)}</td>
              </tr>
            ))}
            <tr className="border-t-2 border-[#333] font-semibold">
              <td className="py-2">Total TTC</td>
              <td className="py-2 text-right">{money(totals.ttc)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      {(qt.paymentTerms || qt.deliveryTerms || qt.notes) && (
        <section className="mt-8 space-y-3">
          {qt.paymentTerms && (
            <p>
              <span className="font-semibold">Conditions de paiement : </span>
              {qt.paymentTerms}
            </p>
          )}
          {qt.deliveryTerms && (
            <p>
              <span className="font-semibold">Conditions de livraison : </span>
              {qt.deliveryTerms}
            </p>
          )}
          {qt.notes && <p className="whitespace-pre-line">{qt.notes}</p>}
        </section>
      )}
    </div>
  );
}
