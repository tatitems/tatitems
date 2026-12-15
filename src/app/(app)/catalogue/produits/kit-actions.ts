"use server";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { assertPermission } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { failure, type ActionState } from "@/lib/action-state";
import { fmtQty, parseQty } from "@/lib/stock-types";

const bad = (field: string, message: string): ActionState => ({ ok: false, message: "Vérifiez les champs signalés.", fieldErrors: { [field]: message } });

/** Ajoute un composant au kit, ou change sa quantité s'il y est déjà. */
export async function setKitComponent(kitId: string, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("products", "edit");
    const componentId = String(form.get("componentId") ?? "");
    const quantity = parseQty(String(form.get("quantity") ?? ""));
    if (!componentId) return bad("componentId", "Choisissez un produit.");
    if (!quantity) return bad("quantity", "Quantité positive attendue.");
    if (componentId === kitId) return bad("componentId", "Un kit ne peut pas se contenir lui-même.");
    await db.transaction(async (tx) => {
      const [kit] = await tx.select().from(schema.product).where(eq(schema.product.id, kitId));
      if (!kit?.isKit) throw new Error("Ce produit n'est pas un kit.");
      const [c] = await tx.select().from(schema.product).where(eq(schema.product.id, componentId));
      if (!c) throw new Error("Produit inconnu.");
      if (c.isKit) throw new Error("Un kit ne peut pas contenir un autre kit.");
      if (c.tracking === "serial" && !Number.isInteger(quantity)) throw new Error("Un produit suivi par numéro de série se compte en unités entières.");
      await tx
        .insert(schema.kitComponent)
        .values({ kitId, componentId, quantity: String(quantity) })
        .onConflictDoUpdate({ target: [schema.kitComponent.kitId, schema.kitComponent.componentId], set: { quantity: String(quantity) } });
      await writeAudit(tx, me, {
        action: "update",
        entity: "product",
        entityId: kitId,
        summary: `Kit ${kit.reference} : ${fmtQty(quantity)} × ${c.reference} dans la composition`,
      });
    });
    revalidatePath(`/catalogue/produits/${kitId}`);
    return { ok: true, message: "Composition enregistrée." };
  } catch (e) {
    return failure(e);
  }
}

export async function removeKitComponent(kitId: string, componentId: string, _: ActionState, __: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("products", "edit");
    await db.transaction(async (tx) => {
      const [row] = await tx
        .delete(schema.kitComponent)
        .where(and(eq(schema.kitComponent.kitId, kitId), eq(schema.kitComponent.componentId, componentId)))
        .returning();
      if (!row) throw new Error("Composant introuvable.");
      const [k] = await tx.select({ ref: schema.product.reference }).from(schema.product).where(eq(schema.product.id, kitId));
      const [c] = await tx.select({ ref: schema.product.reference }).from(schema.product).where(eq(schema.product.id, componentId));
      await writeAudit(tx, me, { action: "update", entity: "product", entityId: kitId, summary: `Kit ${k.ref} : ${c.ref} retiré de la composition` });
    });
    revalidatePath(`/catalogue/produits/${kitId}`);
    return { ok: true };
  } catch (e) {
    return failure(e);
  }
}
