import type { Metadata } from "next";
import Link from "next/link";
import { and, asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { isMovementType, MOVEMENT_TYPES } from "@/lib/stock-types";
import { MovementForm } from "./movement-form";

export const metadata: Metadata = { title: "Nouveau mouvement" };

export default async function NewMovementPage({ searchParams }: PageProps<"/stock/mouvements/nouveau">) {
  const me = await requirePermission("stock", "create");
  const sp = await searchParams;
  const type = typeof sp.type === "string" && isMovementType(sp.type) && MOVEMENT_TYPES[sp.type].manual ? sp.type : "initial";
  const produit = typeof sp.produit === "string" ? sp.produit : "";

  const products = await db
    .select({ id: schema.product.id, ref: schema.product.reference, name: schema.product.designation })
    .from(schema.product)
    .where(and(eq(schema.product.active, true), eq(schema.product.isKit, false)))
    .orderBy(asc(schema.product.reference));
  const warehouses = await db.select().from(schema.warehouse).where(eq(schema.warehouse.active, true)).orderBy(asc(schema.warehouse.name));

  return (
    <>
      <PageHeader
        eyebrow="Stock"
        title="Nouveau mouvement"
        description="Toute variation de stock passe par un mouvement numéroté et conservé. Une erreur se corrige par un contre-mouvement, jamais par une suppression."
        actions={
          <Link href="/stock/mouvements" className="btn btn-ghost">
            Retour
          </Link>
        }
      />
      <MovementForm
        products={products.map((p) => ({ id: p.id, label: `${p.ref} – ${p.name}` }))}
        warehouses={warehouses.map((w) => ({ code: w.code, name: w.name, quarantine: w.quarantine }))}
        initialType={type}
        initialProduct={products.some((p) => p.id === produit) ? produit : ""}
        canCosts={me.permissions.has("special:costs")}
        canNegative={me.permissions.has("special:negative_stock")}
        canApprove={can(me, "stock", "validate")}
      />
    </>
  );
}
