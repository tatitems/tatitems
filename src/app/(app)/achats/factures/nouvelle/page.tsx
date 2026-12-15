import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/authz";
import { todayMorocco } from "@/lib/lots";
import { PO_STATUS, type PoStatus } from "@/lib/purchase";
import { rateOn } from "@/lib/settings";
import { INVOICEABLE, invoicedSoFar } from "@/lib/supplier-invoice";
import { NoCosts } from "../../commandes/no-costs";
import { InvoiceForm } from "../invoice-form";

export const metadata: Metadata = { title: "Nouvelle facture fournisseur" };

export default async function NewInvoicePage({ searchParams }: PageProps<"/achats/factures/nouvelle">) {
  const me = await requirePermission("purchases", "create");
  if (!me.permissions.has("special:costs")) return <NoCosts />;
  const orderId = Number((await searchParams).commande);
  if (!Number.isInteger(orderId)) notFound();
  const [row] = await db
    .select({ po: schema.purchaseOrder, supplier: schema.supplier.tradeName })
    .from(schema.purchaseOrder)
    .innerJoin(schema.supplier, eq(schema.supplier.id, schema.purchaseOrder.supplierId))
    .where(eq(schema.purchaseOrder.id, orderId));
  if (!row) notFound();
  const { po } = row;
  const back = (
    <Link href={`/achats/commandes/${po.id}`} className="btn btn-ghost">
      Retour à la commande
    </Link>
  );
  if (!INVOICEABLE.includes(po.status)) {
    return (
      <>
        <PageHeader eyebrow="Facture fournisseur" title={po.number} actions={back} />
        <p className="card max-w-[640px] p-6 text-sm text-text-2">
          Cette commande est « {PO_STATUS[po.status as PoStatus]?.label ?? po.status} » : seule une commande validée, envoyée ou réceptionnée reçoit une facture.
        </p>
      </>
    );
  }
  const lines = await db
    .select({ l: schema.purchaseOrderLine, ref: schema.product.reference })
    .from(schema.purchaseOrderLine)
    .innerJoin(schema.product, eq(schema.product.id, schema.purchaseOrderLine.productId))
    .where(eq(schema.purchaseOrderLine.orderId, po.id))
    .orderBy(asc(schema.purchaseOrderLine.position));
  const before = await db.transaction((tx) => invoicedSoFar(tx, po.id));
  const today = todayMorocco();
  const rate = await rateOn(po.currency, today);

  return (
    <>
      <PageHeader
        eyebrow={`Facture fournisseur · ${row.supplier}`}
        title={`Facture de la commande ${po.number}`}
        description="Saisissez la facture telle qu'elle est reçue. Le système la rapproche de la commande et des réceptions : sans écart, elle est bonne à payer ; avec écart, elle attend une validation."
        actions={back}
      />
      <InvoiceForm
        orderId={po.id}
        currency={po.currency}
        today={today}
        rate={rate?.rate ?? null}
        shippingLeft={Math.max(0, Number(po.shippingCost) - before.shipping)}
        shippingTaxRate={Number(po.shippingTaxRate)}
        lines={lines.map(({ l, ref }) => ({
          id: l.id,
          position: l.position,
          ref,
          designation: l.designation,
          ordered: Number(l.quantity),
          received: Number(l.receivedQty),
          invoiced: before.qty.get(l.id) ?? 0,
          unitPrice: Number(l.unitPrice),
          discountPct: Number(l.discountPct),
          taxRate: Number(l.taxRate),
        }))}
      />
    </>
  );
}
