"use server";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, ne } from "drizzle-orm";
import { db, schema, type Tx } from "@/db";
import { assertPermission, type CurrentUser } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { failure, fromZod, type ActionState } from "@/lib/action-state";
import { productInput } from "@/lib/product-input";
import { deleteUpload, saveUpload } from "@/lib/storage";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");

function parse(form: FormData) {
  return productInput.safeParse({
    reference: str(form, "reference"),
    designation: str(form, "designation"),
    categoryId: str(form, "categoryId"),
    brandId: str(form, "brandId"),
    manufacturerRef: str(form, "manufacturerRef"),
    description: str(form, "description"),
    barcode: str(form, "barcode"),
    unitCode: str(form, "unitCode"),
    purchasePrice: str(form, "purchasePrice"),
    salePrice: str(form, "salePrice"),
    taxRateId: str(form, "taxRateId"),
    minStock: str(form, "minStock") || "0",
    maxStock: str(form, "maxStock"),
    defaultWarehouse: str(form, "defaultWarehouse"),
    defaultLocation: str(form, "defaultLocation"),
    tracking: str(form, "tracking") || "none",
    expiryManaged: form.get("expiryManaged") === "on",
    customMade: form.get("customMade") === "on",
    isKit: form.get("isKit") === "on",
    regNumber: str(form, "regNumber"),
    regDate: str(form, "regDate"),
  });
}

/** Un produit ne devient kit que sans stock ni rôle de composant ; il cesse d'être kit une fois vidé de ses composants. */
async function checkKitSwitch(tx: Tx, id: string, toKit: boolean) {
  if (toKit) {
    const [st] = await tx.select({ id: schema.stockBalance.id }).from(schema.stockBalance).where(and(eq(schema.stockBalance.productId, id), ne(schema.stockBalance.qty, "0"))).limit(1);
    if (st) throw new Error("Ce produit a du stock : il ne peut pas devenir un kit (un kit n'a pas de stock propre).");
    const [c] = await tx.select({ k: schema.kitComponent.kitId }).from(schema.kitComponent).where(eq(schema.kitComponent.componentId, id)).limit(1);
    if (c) throw new Error("Ce produit est composant d'un kit : il ne peut pas être lui-même un kit.");
  } else {
    const [c] = await tx.select({ k: schema.kitComponent.kitId }).from(schema.kitComponent).where(eq(schema.kitComponent.kitId, id)).limit(1);
    if (c) throw new Error("Retirez d'abord les composants du kit.");
  }
}

const canCosts = (me: CurrentUser) => me.permissions.has("special:costs");
const same = (a: string | null | undefined, b: string | null | undefined) => (a == null ? null : Number(a)) === (b == null ? null : Number(b));

export async function saveProduct(id: string | null, _: ActionState, form: FormData): Promise<ActionState> {
  let newId = "";
  try {
    const me = await assertPermission("products", id ? "edit" : "create");
    const parsed = parse(form);
    if (!parsed.success) return fromZod(parsed.error);
    const data = parsed.data;

    const [dup] = await db
      .select({ id: schema.product.id })
      .from(schema.product)
      .where(and(eq(schema.product.reference, data.reference), id ? ne(schema.product.id, id) : undefined));
    if (dup) return { ok: false, fieldErrors: { reference: "Cette référence existe déjà." } };

    // Sans le droit « coûts », le prix d'achat n'est ni lu ni modifié (SFD 13).
    const values = { ...data, purchasePrice: data.purchasePrice };
    if (!canCosts(me)) delete (values as Partial<typeof values>).purchasePrice;

    await db.transaction(async (tx) => {
      if (id) {
        const [before] = await tx.select().from(schema.product).where(eq(schema.product.id, id));
        if (!before) throw new Error("Produit introuvable.");
        if (data.isKit !== before.isKit) await checkKitSwitch(tx, id, data.isKit);
        await tx.update(schema.product).set({ ...values, updatedAt: new Date() }).where(eq(schema.product.id, id));
        if (!same(before.salePrice, data.salePrice)) {
          await tx.insert(schema.productPriceHistory).values({ productId: id, kind: "sale", oldPrice: before.salePrice, newPrice: data.salePrice, userName: me.name });
        }
        if ("purchasePrice" in values && !same(before.purchasePrice, data.purchasePrice)) {
          await tx.insert(schema.productPriceHistory).values({ productId: id, kind: "purchase", oldPrice: before.purchasePrice, newPrice: data.purchasePrice, userName: me.name });
        }
        const { purchasePrice: bp, ...beforeSafe } = before;
        const { purchasePrice: ap, ...afterSafe } = data;
        await writeAudit(tx, me, {
          action: "update",
          entity: "product",
          entityId: id,
          summary: `Produit modifié : ${data.reference} – ${data.designation}`,
          // Le journal est lisible par l'administrateur ; le coût n'y figure que si l'auteur a le droit de le voir.
          before: canCosts(me) ? { ...beforeSafe, purchasePrice: bp } : beforeSafe,
          after: canCosts(me) ? { ...afterSafe, purchasePrice: ap } : afterSafe,
        });
      } else {
        newId = randomUUID();
        await tx.insert(schema.product).values({ id: newId, ...values });
        await tx.insert(schema.productPriceHistory).values({ productId: newId, kind: "sale", oldPrice: null, newPrice: data.salePrice, userName: me.name });
        if ("purchasePrice" in values && data.purchasePrice != null) {
          await tx.insert(schema.productPriceHistory).values({ productId: newId, kind: "purchase", oldPrice: null, newPrice: data.purchasePrice, userName: me.name });
        }
        await writeAudit(tx, me, { action: "create", entity: "product", entityId: newId, summary: `Produit créé : ${data.reference} – ${data.designation}` });
      }
    });
    revalidatePath("/catalogue", "layout");
    if (id) return { ok: true, message: "Produit enregistré." };
  } catch (e) {
    return failure(e);
  }
  redirect(`/catalogue/produits/${newId}`);
}

/** Un produit ne se supprime jamais (SFD 4.3) : il se désactive. */
export async function setProductActive(id: string, active: boolean, _: ActionState, __: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("products", "edit");
    await db.transaction(async (tx) => {
      const [p] = await tx.update(schema.product).set({ active, updatedAt: new Date() }).where(eq(schema.product.id, id)).returning();
      if (!p) throw new Error("Produit introuvable.");
      await writeAudit(tx, me, {
        action: active ? "reactivate" : "deactivate",
        entity: "product",
        entityId: id,
        summary: `Produit ${active ? "réactivé" : "désactivé"} : ${p.reference}`,
      });
    });
    revalidatePath("/catalogue", "layout");
    return { ok: true, message: active ? "Produit réactivé." : "Produit désactivé : il n'apparaîtra plus dans les nouveaux documents." };
  } catch (e) {
    return failure(e);
  }
}

export async function uploadProductFiles(productId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const saved: string[] = [];
  try {
    const me = await assertPermission("products", "edit");
    const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
    if (!files.length) return { ok: false, fieldErrors: { files: "Choisissez au moins un fichier." } };
    if (files.length > 10) return { ok: false, fieldErrors: { files: "10 fichiers au plus à la fois." } };
    const [p] = await db.select({ ref: schema.product.reference }).from(schema.product).where(eq(schema.product.id, productId));
    if (!p) throw new Error("Produit introuvable.");

    const rows: (typeof schema.productFile.$inferInsert)[] = [];
    for (const f of files) {
      const s = await saveUpload(f);
      saved.push(s.key);
      rows.push({ id: randomUUID(), productId, kind: s.kind, name: f.name.slice(0, 200), mime: s.mime, size: s.size, storageKey: s.key, createdBy: me.id });
    }
    await db.transaction(async (tx) => {
      await tx.insert(schema.productFile).values(rows);
      await writeAudit(tx, me, {
        action: "attach",
        entity: "product",
        entityId: productId,
        summary: `${rows.length} fichier(s) ajouté(s) au produit ${p.ref} : ${rows.map((r) => r.name).join(", ")}`,
      });
    });
    revalidatePath(`/catalogue/produits/${productId}`);
    return { ok: true, message: `${rows.length} fichier(s) ajouté(s).` };
  } catch (e) {
    for (const k of saved) await deleteUpload(k);
    return failure(e);
  }
}

export async function deleteProductFile(fileId: string, _: ActionState, __: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("products", "edit");
    const [f] = await db.select().from(schema.productFile).where(eq(schema.productFile.id, fileId));
    if (!f) return { ok: false, message: "Fichier introuvable." };
    await db.transaction(async (tx) => {
      await tx.delete(schema.productFile).where(eq(schema.productFile.id, fileId));
      await writeAudit(tx, me, { action: "detach", entity: "product", entityId: f.productId, summary: `Fichier retiré : ${f.name}`, before: { name: f.name, size: f.size } });
    });
    await deleteUpload(f.storageKey);
    revalidatePath(`/catalogue/produits/${f.productId}`);
    return { ok: true };
  } catch (e) {
    return failure(e);
  }
}
