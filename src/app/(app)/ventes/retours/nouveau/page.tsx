import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { db, schema, type Tx } from "@/db";
import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/authz";
import { returnedByPick } from "@/lib/customer-return";
import { todayMorocco } from "@/lib/lots";
import { ReturnForm, type PickOpt } from "../return-form";

export const metadata: Metadata = { title: "Nouveau retour client" };

export default async function NewReturnPage({ searchParams }: PageProps<"/ventes/retours/nouveau">) {
  await requirePermission("sales", "create");
  const sp = await searchParams;
  const id = Number(sp.bon);
  if (!Number.isInteger(id)) notFound();
  const [row] = await db
    .select({ d: schema.delivery, customer: schema.customer.name })
    .from(schema.delivery)
    .innerJoin(schema.customer, eq(schema.customer.id, schema.delivery.customerId))
    .where(eq(schema.delivery.id, id));
  if (!row) notFound();
  if (row.d.status !== "delivered") redirect(`/ventes/livraisons/${id}`);
  const done = await returnedByPick(db as unknown as Tx, id);
  const rows = await db
    .select({ k: schema.deliveryPick, ref: schema.product.reference, designation: schema.product.designation, lot: schema.stockLot.number })
    .from(schema.deliveryPick)
    .innerJoin(schema.product, eq(schema.product.id, schema.deliveryPick.productId))
    .leftJoin(schema.stockLot, eq(schema.stockLot.id, schema.deliveryPick.lotId))
    .where(eq(schema.deliveryPick.deliveryId, id))
    .orderBy(asc(schema.deliveryPick.id));
  const picks: PickOpt[] = rows.map(({ k, ref, designation, lot }) => ({ pickId: k.id, ref, designation, lot, delivered: Number(k.quantity), returnable: Math.round((Number(k.quantity) - (done.get(k.id) ?? 0)) * 1000) / 1000 }));
  return (
    <>
      <PageHeader
        eyebrow="Ventes"
        title={`Retour du bon ${row.d.number}`}
        description={`${row.customer}. Les produits retournés entrent en Quarantaine, référencés à ce bon et à leur lot. La direction décide ensuite : accepté (avoir à émettre) ou refusé.`}
        actions={
          <Link href={`/ventes/livraisons/${id}`} className="btn btn-ghost">
            Retour
          </Link>
        }
      />
      {picks.length === 0 ? <p className="card p-5 text-sm text-text-2">Ce bon ne contient aucun produit en stock : rien à retourner par ce circuit.</p> : <ReturnForm deliveryId={id} picks={picks} today={todayMorocco()} />}
    </>
  );
}
