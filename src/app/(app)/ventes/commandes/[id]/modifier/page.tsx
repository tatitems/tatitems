import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/authz";
import { SO_EDITABLE, type SoStatus } from "@/lib/sales-order";
import { thresholdValue } from "@/lib/settings";
import { quoteFormData } from "../../../devis/form-data";
import { QuoteForm } from "../../../devis/quote-form";

export const metadata: Metadata = { title: "Modifier la commande" };

export default async function EditOrderPage({ params }: PageProps<"/ventes/commandes/[id]/modifier">) {
  await requirePermission("sales", "edit");
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const [o] = await db.select().from(schema.salesOrder).where(eq(schema.salesOrder.id, id));
  if (!o) notFound();
  if (!SO_EDITABLE.includes(o.status as SoStatus)) redirect(`/ventes/commandes/${id}`);
  const lines = await db.select().from(schema.salesOrderLine).where(eq(schema.salesOrderLine.orderId, id)).orderBy(asc(schema.salesOrderLine.position));
  const data = await quoteFormData();
  return (
    <>
      <PageHeader
        eyebrow="Ventes"
        title={`Modifier ${o.number}`}
        actions={
          <Link href={`/ventes/commandes/${id}`} className="btn btn-ghost">
            Retour
          </Link>
        }
      />
      <QuoteForm
        mode="order"
        id={id}
        {...data}
        maxDiscountLimit={await thresholdValue("max_discount", 10)}
        initial={{
          customerId: o.customerId,
          quoteDate: o.orderDate,
          validUntil: o.expectedDate ?? "",
          paymentTerms: o.paymentTerms,
          deliveryTerms: o.deliveryTerms,
          notes: o.notes,
          kind: o.kind,
          caseRef: o.caseRef,
          depositPct: o.depositPct == null ? "" : String(Number(o.depositPct)),
          lines: lines.map((l, i) => ({ key: `e${i}`, productId: l.productId, quantity: String(Number(l.quantity)), unitPrice: String(Number(l.unitPrice)), discountPct: String(Number(l.discountPct)), taxRate: String(Number(l.taxRate)) })),
        }}
      />
    </>
  );
}
