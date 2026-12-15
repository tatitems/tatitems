import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { asc, eq, inArray } from "drizzle-orm";
import { db, schema, type Tx } from "@/db";
import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/authz";
import { DELIVERABLE, pickCandidates } from "@/lib/delivery";
import { todayMorocco } from "@/lib/lots";
import { deliverable } from "@/lib/sales-order";
import { DeliveryForm, type LineOpt } from "../delivery-form";

export const metadata: Metadata = { title: "Nouvelle livraison" };

export default async function NewDeliveryPage({ searchParams }: PageProps<"/ventes/livraisons/nouvelle">) {
  await requirePermission("sales", "edit");
  const sp = await searchParams;
  const orderId = Number(sp.commande);
  if (!Number.isInteger(orderId)) notFound();
  const [o] = await db.select().from(schema.salesOrder).where(eq(schema.salesOrder.id, orderId));
  if (!o) notFound();
  if (!DELIVERABLE.includes(o.status) || !deliverable(o.kind, o.customStage)) redirect(`/ventes/commandes/${orderId}`);
  const lines = await db
    .select({ l: schema.salesOrderLine, p: schema.product })
    .from(schema.salesOrderLine)
    .innerJoin(schema.product, eq(schema.product.id, schema.salesOrderLine.productId))
    .where(eq(schema.salesOrderLine.orderId, orderId))
    .orderBy(asc(schema.salesOrderLine.position));
  const kitIds = lines.filter(({ p }) => p.isKit).map(({ p }) => p.id);
  const comps = kitIds.length ? await db.select({ k: schema.kitComponent, ref: schema.product.reference }).from(schema.kitComponent).innerJoin(schema.product, eq(schema.product.id, schema.kitComponent.componentId)).where(inArray(schema.kitComponent.kitId, kitIds)) : [];
  const stockIds = [...new Set(lines.filter(({ p }) => !p.customMade).flatMap(({ p }) => (p.isKit ? comps.filter((c) => c.k.kitId === p.id).map((c) => c.k.componentId) : [p.id])))];
  const cands = await pickCandidates(db as unknown as Tx, stockIds, orderId);
  const opts: LineOpt[] = lines
    .map(({ l, p }) => {
      const remaining = Math.round((Number(l.quantity) - Number(l.deliveredQty)) * 1000) / 1000;
      const parts = p.customMade ? [] : p.isKit ? comps.filter((c) => c.k.kitId === p.id).map((c) => ({ productId: c.k.componentId, ref: c.ref, perUnit: Number(c.k.quantity) })) : [{ productId: p.id, ref: p.reference, perUnit: 1 }];
      return {
        orderLineId: l.id,
        ref: p.reference + (p.isKit ? " (kit)" : ""),
        designation: l.designation,
        remaining,
        unit: p.unitCode,
        components: parts.map((c) => ({ ...c, candidates: cands.filter((x) => x.productId === c.productId).map(({ balanceId, label, expiry, available }) => ({ balanceId, label, expiry, available })) })),
      };
    })
    .filter((l) => l.remaining > 0);

  return (
    <>
      <PageHeader
        eyebrow="Ventes"
        title={`Livrer ${o.number}`}
        description="Choisissez les quantités et les lots ou numéros de série remis. Le bon sort le stock ; le reste de la commande reste réservé."
        actions={
          <Link href={`/ventes/commandes/${orderId}`} className="btn btn-ghost">
            Retour
          </Link>
        }
      />
      <DeliveryForm orderId={orderId} lines={opts} today={todayMorocco()} />
    </>
  );
}
