import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/authz";
import { todayMorocco } from "@/lib/lots";
import { PO_STATUS, type PoStatus } from "@/lib/purchase";
import { RECEIVABLE } from "@/lib/receiving";
import { ReceiptForm } from "../receipt-form";

export const metadata: Metadata = { title: "Nouvelle réception" };

export default async function NewReceiptPage({ searchParams }: PageProps<"/achats/receptions/nouvelle">) {
  await requirePermission("stock", "create");
  await requirePermission("purchases", "view");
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
  if (!RECEIVABLE.includes(po.status)) {
    return (
      <>
        <PageHeader eyebrow="Réception" title={po.number} actions={back} />
        <p className="card max-w-[640px] p-6 text-sm text-text-2">
          Cette commande est « {PO_STATUS[po.status as PoStatus]?.label ?? po.status} » : seule une commande validée, envoyée ou partiellement réceptionnée se réceptionne.
        </p>
      </>
    );
  }
  const lines = await db
    .select({ l: schema.purchaseOrderLine, p: schema.product })
    .from(schema.purchaseOrderLine)
    .innerJoin(schema.product, eq(schema.product.id, schema.purchaseOrderLine.productId))
    .where(eq(schema.purchaseOrderLine.orderId, po.id))
    .orderBy(asc(schema.purchaseOrderLine.position));
  const warehouses = (await db.select().from(schema.warehouse).where(eq(schema.warehouse.active, true)).orderBy(asc(schema.warehouse.name))).filter((w) => !w.quarantine);

  return (
    <>
      <PageHeader
        eyebrow={`Réception · ${row.supplier}`}
        title={`Réceptionner ${po.number}`}
        description="Contrôlez chaque ligne : quantités, lots, dates d'expiration, emballage. Les quantités conformes entrent en stock ; les non conformes vont en Quarantaine."
        actions={back}
      />
      <ReceiptForm
        orderId={po.id}
        today={todayMorocco()}
        defaultWarehouse={po.deliveryWarehouse ?? "PRINC"}
        warehouses={warehouses.map((w) => ({ code: w.code, name: w.name }))}
        lines={lines.map(({ l, p }) => ({
          id: l.id,
          position: l.position,
          ref: p.reference,
          designation: l.designation,
          unit: p.unitCode,
          remaining: Math.round((Number(l.quantity) - Number(l.receivedQty)) * 1000) / 1000,
          tracking: p.tracking,
          expiryManaged: p.expiryManaged,
        }))}
      />
    </>
  );
}
