import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requirePermission } from "@/lib/authz";
import { amountInWords, KIND_LABEL, PURPOSE_LABEL } from "@/lib/invoice-rules";
import { formatMad } from "@/lib/pricing";
import { quoteTotals } from "@/lib/quote";
import { PrintButton } from "../../../../print-button";

export const metadata: Metadata = { title: "Facture" };

export default async function PrintInvoicePage({ params }: PageProps<"/ventes/factures/[id]/imprimer">) {
  await requirePermission("invoicing", "view");
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const [row] = await db
    .select({ i: schema.salesInvoice, c: schema.customer, order: schema.salesOrder.number })
    .from(schema.salesInvoice)
    .innerJoin(schema.customer, eq(schema.customer.id, schema.salesInvoice.customerId))
    .leftJoin(schema.salesOrder, eq(schema.salesOrder.id, schema.salesInvoice.orderId))
    .where(eq(schema.salesInvoice.id, id));
  if (!row || row.i.status === "draft") notFound();
  const { i, c } = row;
  const [co] = await db.select().from(schema.companySettings).limit(1);
  const lines = await db.select().from(schema.salesInvoiceLine).where(eq(schema.salesInvoiceLine.invoiceId, id)).orderBy(asc(schema.salesInvoiceLine.position));
  const dels = await db.select({ number: schema.delivery.number }).from(schema.delivery).where(eq(schema.delivery.invoiceId, id)).orderBy(asc(schema.delivery.id));
  const t = quoteTotals(lines.map((l) => ({ quantity: Number(l.quantity), unitPrice: Number(l.unitPrice), discountPct: Number(l.discountPct), taxRate: Number(l.taxRate) })));
  const date = (x: string) => new Intl.DateTimeFormat("fr-MA", { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(`${x}T00:00:00Z`));
  const proforma = i.kind === "proforma";
  const credit = i.kind === "credit_note";
  const title = i.kind !== "invoice" ? KIND_LABEL[i.kind] : PURPOSE_LABEL[i.purpose] || "Facture";
  const refs = [row.order && `Commande ${row.order}`, dels.length > 0 && `Bon(s) de livraison ${dels.map((d) => d.number).join(", ")}`].filter(Boolean).join(" · ");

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
          <p className="mt-1 text-[11px] text-[#555]">{[co?.ice && `ICE ${co.ice}`, co?.taxId && `IF ${co.taxId}`, co?.tradeRegister && `RC ${co.tradeRegister}`, co?.professionalTax && `TP ${co.professionalTax}`].filter(Boolean).join(" · ")}</p>
        </div>
        <div className="text-right">
          <h1 className="text-2xl font-semibold">{title}</h1>
          <p className="mt-1 font-mono text-base">{i.number}</p>
          <p className="mt-3">Date : {date(i.invoiceDate)}</p>
          {!proforma && !credit && <p>Échéance : {date(i.dueDate)}</p>}
        </div>
      </header>
      <section className="my-6 flex justify-between gap-8">
        <div>
          <p className="text-[11px] uppercase tracking-wide text-[#777]">Client</p>
          <p className="font-semibold">{c.name}</p>
          {c.address && <p className="whitespace-pre-line">{c.address}</p>}
          {c.city && <p>{c.city}</p>}
          {c.ice && <p>ICE {c.ice}</p>}
        </div>
        {refs && <p className="max-w-[300px] text-right text-[#555]">{refs}</p>}
      </section>
      <table className="w-full border-collapse">
        <thead>
          <tr className="border-y border-[#999] text-left text-[11px] uppercase text-[#555]">
            <th className="py-2">Désignation</th>
            <th className="py-2 text-right">Qté</th>
            <th className="py-2 text-right">PU HT</th>
            <th className="py-2 text-right">Remise</th>
            <th className="py-2 text-right">TVA</th>
            <th className="py-2 text-right">Total HT</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.id} className="border-b border-[#ddd]">
              <td className="py-2 pr-2">{l.designation}</td>
              <td className="py-2 text-right">{Number(l.quantity)}</td>
              <td className="py-2 text-right">{formatMad(l.unitPrice)}</td>
              <td className="py-2 text-right">{Number(l.discountPct) ? `${Number(l.discountPct)} %` : ""}</td>
              <td className="py-2 text-right">{Number(l.taxRate)} %</td>
              <td className="py-2 text-right">{formatMad(l.lineHt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <section className="mt-4 ml-auto w-[300px]">
        <p className="flex justify-between">
          <span>Total HT</span>
          <span>{formatMad(t.ht)}</span>
        </p>
        {t.taxes.map((x) => (
          <p key={x.rate} className="flex justify-between text-[#555]">
            <span>
              TVA {x.rate} % sur {formatMad(x.base)}
            </span>
            <span>{formatMad(x.tax)}</span>
          </p>
        ))}
        <p className="mt-1 flex justify-between border-t border-[#999] pt-1 text-base font-semibold">
          <span>Total TTC</span>
          <span>{formatMad(t.ttc)}</span>
        </p>
        {i.kind === "invoice" && Number(i.paidAmount) > 0 && (
          <p className="flex justify-between text-[#555]">
            <span>Réglé (paiements et avoirs)</span>
            <span>{formatMad(i.paidAmount)}</span>
          </p>
        )}
      </section>
      <p className="mt-6">
        Arrêté {proforma ? "la présente pro forma" : credit ? "le présent avoir" : "la présente facture"} à la somme de : <strong>{amountInWords(t.ttc)}</strong> TTC.
      </p>
      {(i.paymentTerms || i.paymentMethod) && <p className="mt-3">Paiement : {[i.paymentTerms, i.paymentMethod].filter(Boolean).join(" · ")}</p>}
      {co?.rib && (
        <p className="mt-1">
          Coordonnées bancaires : {co.bankName} {co.rib}
        </p>
      )}
      {i.notes && <p className="mt-3 whitespace-pre-line text-[#555]">{i.notes}</p>}
      {proforma && <p className="mt-4 text-[#555]">Document sans valeur de facture : il ne constitue pas une créance.</p>}
    </div>
  );
}
