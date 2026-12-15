import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/authz";
import { EDITABLE, type PoStatus } from "@/lib/purchase";
import { orderFormData } from "../../form-data";
import { NoCosts } from "../../no-costs";
import { OrderForm } from "../../order-form";

export const metadata: Metadata = { title: "Modifier la commande" };

export default async function EditOrderPage({ params }: PageProps<"/achats/commandes/[id]/modifier">) {
  const me = await requirePermission("purchases", "edit");
  if (!me.permissions.has("special:costs")) return <NoCosts />;
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const [po] = await db.select().from(schema.purchaseOrder).where(eq(schema.purchaseOrder.id, id));
  if (!po) notFound();
  if (!EDITABLE.includes(po.status as PoStatus)) redirect(`/achats/commandes/${id}`);
  const lines = await db.select().from(schema.purchaseOrderLine).where(eq(schema.purchaseOrderLine.orderId, id)).orderBy(asc(schema.purchaseOrderLine.position));
  const data = await orderFormData();
  const str = (v: string | null) => (v == null ? "" : String(Number(v)));
  return (
    <>
      <PageHeader
        eyebrow="Commande fournisseur"
        title={`Modifier ${po.number}`}
        description={po.status === "pending" ? "Elle attend la validation de la direction : l'enregistrer la renvoie en brouillon." : undefined}
        actions={
          <Link href={`/achats/commandes/${id}`} className="btn btn-ghost">
            Retour
          </Link>
        }
      />
      <OrderForm
        id={id}
        {...data}
        initial={{
          supplierId: po.supplierId,
          orderDate: po.orderDate,
          expectedDate: po.expectedDate ?? "",
          currency: po.currency,
          exchangeRate: str(po.exchangeRate),
          shippingCost: str(po.shippingCost),
          shippingTaxRate: str(po.shippingTaxRate),
          deliveryWarehouse: po.deliveryWarehouse ?? "",
          docLanguage: po.docLanguage,
          paymentTerms: po.paymentTerms,
          notes: po.notes,
          lines: lines.map((l) => ({
            key: `l${l.id}`,
            productId: l.productId,
            supplierRef: l.supplierRef,
            quantity: str(l.quantity),
            unitPrice: str(l.unitPrice),
            discountPct: str(l.discountPct),
            taxRate: str(l.taxRate),
          })),
        }}
      />
    </>
  );
}
