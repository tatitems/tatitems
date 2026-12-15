import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requirePermission } from "@/lib/authz";
import { PrintButton } from "../../../../print-button";

export const metadata: Metadata = { title: "Bon de livraison" };

export default async function PrintDeliveryPage({ params }: PageProps<"/ventes/livraisons/[id]/imprimer">) {
  await requirePermission("sales", "view");
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const [row] = await db
    .select({ d: schema.delivery, order: schema.salesOrder.number, c: schema.customer })
    .from(schema.delivery)
    .innerJoin(schema.salesOrder, eq(schema.salesOrder.id, schema.delivery.orderId))
    .innerJoin(schema.customer, eq(schema.customer.id, schema.delivery.customerId))
    .where(eq(schema.delivery.id, id));
  if (!row || row.d.status === "cancelled") notFound();
  const { d, c } = row;
  const [co] = await db.select().from(schema.companySettings).limit(1);
  const items = await db
    .select({ i: schema.deliveryItem, ref: schema.product.reference, designation: schema.salesOrderLine.designation, unit: schema.product.unitCode })
    .from(schema.deliveryItem)
    .innerJoin(schema.salesOrderLine, eq(schema.salesOrderLine.id, schema.deliveryItem.orderLineId))
    .innerJoin(schema.product, eq(schema.product.id, schema.salesOrderLine.productId))
    .where(eq(schema.deliveryItem.deliveryId, id))
    .orderBy(asc(schema.deliveryItem.id));
  const picks = await db
    .select({ k: schema.deliveryPick, ref: schema.product.reference, designation: schema.product.designation, lot: schema.stockLot.number, expiry: schema.stockLot.expiryDate, kind: schema.stockLot.kind })
    .from(schema.deliveryPick)
    .innerJoin(schema.product, eq(schema.product.id, schema.deliveryPick.productId))
    .leftJoin(schema.stockLot, eq(schema.stockLot.id, schema.deliveryPick.lotId))
    .where(eq(schema.deliveryPick.deliveryId, id))
    .orderBy(asc(schema.deliveryPick.id));
  const qty = (v: string) => new Intl.NumberFormat("fr-MA", { maximumFractionDigits: 3 }).format(Number(v));
  const date = (x: string) => new Intl.DateTimeFormat("fr-MA", { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(`${x}T00:00:00Z`));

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
          <p className="mt-1 text-[11px] text-[#555]">{[co?.ice && `ICE ${co.ice}`, co?.taxId && `IF ${co.taxId}`, co?.tradeRegister && `RC ${co.tradeRegister}`].filter(Boolean).join(" · ")}</p>
        </div>
        <div className="text-right">
          <h1 className="text-2xl font-semibold">Bon de livraison</h1>
          <p className="mt-1 font-mono text-base">{d.number}</p>
          <p className="mt-3">Date : {date(d.deliveryDate)}</p>
          <p>Commande : {row.order}</p>
        </div>
      </header>
      <section className="mt-6">
        <p className="text-[11px] uppercase tracking-wide text-[#666]">Livré à</p>
        <p className="font-semibold">{c.name}</p>
        {c.address && <p className="whitespace-pre-line">{c.address}</p>}
        {c.city && <p>{c.city}</p>}
        {c.contactName && <p>À l&apos;attention de {c.contactName}</p>}
      </section>
      <table className="mt-8 w-full border-collapse">
        <thead>
          <tr className="border-b-2 border-[#333] text-left text-[11px] uppercase tracking-wide">
            <th className="py-2 pr-2">Référence</th>
            <th className="py-2 pr-2">Désignation</th>
            <th className="py-2 text-right">Quantité</th>
          </tr>
        </thead>
        <tbody>
          {items.map(({ i, ref, designation, unit }) => (
            <tr key={i.id} className="border-b border-[#ddd] align-top">
              <td className="py-2 pr-2 font-mono text-[12px]">{ref}</td>
              <td className="py-2 pr-2">{designation}</td>
              <td className="py-2 text-right">
                {qty(i.quantity)} {unit}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {picks.some((p) => p.lot) && (
        <>
          <p className="mt-6 text-[11px] uppercase tracking-wide text-[#666]">Lots et numéros de série remis</p>
          <table className="mt-2 w-full border-collapse">
            <tbody>
              {picks
                .filter((p) => p.lot)
                .map(({ k, ref, lot, expiry, kind }) => (
                  <tr key={k.id} className="border-b border-[#ddd]">
                    <td className="py-1 pr-2 font-mono text-[12px]">{ref}</td>
                    <td className="py-1 pr-2">
                      {kind === "serial" ? "N° de série" : "Lot"} {lot}
                    </td>
                    <td className="py-1 pr-2">{expiry ? `exp. ${date(expiry)}` : ""}</td>
                    <td className="py-1 text-right">{qty(k.quantity)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </>
      )}
      {d.notes && <p className="mt-6 whitespace-pre-line">{d.notes}</p>}
      <section className="mt-12 grid grid-cols-2 gap-12">
        <div className="h-28 border border-[#999] p-2 text-[11px] text-[#666]">Cachet et signature de TATI</div>
        <div className="h-28 border border-[#999] p-2 text-[11px] text-[#666]">Nom, date et signature du client (bon reçu en bon état)</div>
      </section>
    </div>
  );
}
