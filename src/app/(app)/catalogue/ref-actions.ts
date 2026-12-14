"use server";
import { revalidatePath } from "next/cache";
import { and, eq, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { assertPermission } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { failure, fromZod, type ActionState } from "@/lib/action-state";

const name = z.string().trim().min(2, "Nom trop court.").max(120);

/* Catégories (2 niveaux) */

export async function saveCategory(id: number | null, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("products", id ? "edit" : "create");
    const parsed = z
      .object({ name, parentId: z.coerce.number().int().positive().nullable() })
      .safeParse({ name: form.get("name"), parentId: form.get("parentId") ? form.get("parentId") : null });
    if (!parsed.success) return fromZod(parsed.error);
    const { name: n, parentId } = parsed.data;

    if (parentId) {
      const [p] = await db.select().from(schema.category).where(eq(schema.category.id, parentId));
      if (!p) return { ok: false, fieldErrors: { parentId: "Famille inconnue." } };
      if (p.parentId) return { ok: false, fieldErrors: { parentId: "Deux niveaux au plus : choisissez une famille principale." } };
      if (id && parentId === id) return { ok: false, fieldErrors: { parentId: "Une catégorie ne peut pas être sa propre famille." } };
    }
    if (id && parentId) {
      const [child] = await db.select({ id: schema.category.id }).from(schema.category).where(eq(schema.category.parentId, id)).limit(1);
      if (child) return { ok: false, fieldErrors: { parentId: "Cette famille a des sous-familles : elle doit rester au premier niveau." } };
    }
    const [dup] = await db
      .select({ id: schema.category.id })
      .from(schema.category)
      .where(
        and(
          eq(schema.category.name, n),
          parentId ? eq(schema.category.parentId, parentId) : isNull(schema.category.parentId),
          id ? ne(schema.category.id, id) : undefined,
        ),
      );
    if (dup) return { ok: false, fieldErrors: { name: "Ce nom existe déjà à ce niveau." } };

    await db.transaction(async (tx) => {
      if (id) {
        const [before] = await tx.select().from(schema.category).where(eq(schema.category.id, id));
        if (!before) throw new Error("Catégorie introuvable.");
        await tx.update(schema.category).set({ name: n, parentId }).where(eq(schema.category.id, id));
        await writeAudit(tx, me, { action: "update", entity: "category", entityId: String(id), summary: `Catégorie modifiée : ${n}`, before, after: { name: n, parentId } });
      } else {
        const [row] = await tx.insert(schema.category).values({ name: n, parentId }).returning();
        await writeAudit(tx, me, { action: "create", entity: "category", entityId: String(row.id), summary: `Catégorie créée : ${n}`, after: row });
      }
    });
    revalidatePath("/catalogue", "layout");
    return { ok: true, message: id ? "Catégorie enregistrée." : "Catégorie ajoutée." };
  } catch (e) {
    return failure(e);
  }
}

export async function toggleCategory(id: number, active: boolean, _: ActionState, __: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("products", "edit");
    await db.transaction(async (tx) => {
      const [c] = await tx.update(schema.category).set({ active }).where(eq(schema.category.id, id)).returning();
      if (!c) throw new Error("Catégorie introuvable.");
      await writeAudit(tx, me, { action: active ? "reactivate" : "deactivate", entity: "category", entityId: String(id), summary: `Catégorie ${active ? "réactivée" : "désactivée"} : ${c.name}` });
    });
    revalidatePath("/catalogue", "layout");
    return { ok: true };
  } catch (e) {
    return failure(e);
  }
}

/* Marques */

export async function saveBrand(id: number | null, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("products", id ? "edit" : "create");
    const parsed = name.safeParse(form.get("name"));
    if (!parsed.success) return { ok: false, fieldErrors: { name: parsed.error.issues[0].message } };
    const n = parsed.data;
    const [dup] = await db
      .select({ id: schema.brand.id })
      .from(schema.brand)
      .where(and(eq(schema.brand.name, n), id ? ne(schema.brand.id, id) : undefined));
    if (dup) return { ok: false, fieldErrors: { name: "Cette marque existe déjà." } };
    await db.transaction(async (tx) => {
      if (id) {
        const [before] = await tx.select().from(schema.brand).where(eq(schema.brand.id, id));
        if (!before) throw new Error("Marque introuvable.");
        await tx.update(schema.brand).set({ name: n }).where(eq(schema.brand.id, id));
        await writeAudit(tx, me, { action: "update", entity: "brand", entityId: String(id), summary: `Marque renommée : ${before.name} → ${n}`, before, after: { name: n } });
      } else {
        const [row] = await tx.insert(schema.brand).values({ name: n }).returning();
        await writeAudit(tx, me, { action: "create", entity: "brand", entityId: String(row.id), summary: `Marque créée : ${n}` });
      }
    });
    revalidatePath("/catalogue", "layout");
    return { ok: true, message: id ? "Marque enregistrée." : "Marque ajoutée." };
  } catch (e) {
    return failure(e);
  }
}

export async function toggleBrand(id: number, active: boolean, _: ActionState, __: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("products", "edit");
    await db.transaction(async (tx) => {
      const [b] = await tx.update(schema.brand).set({ active }).where(eq(schema.brand.id, id)).returning();
      if (!b) throw new Error("Marque introuvable.");
      await writeAudit(tx, me, { action: active ? "reactivate" : "deactivate", entity: "brand", entityId: String(id), summary: `Marque ${active ? "réactivée" : "désactivée"} : ${b.name}` });
    });
    revalidatePath("/catalogue", "layout");
    return { ok: true };
  } catch (e) {
    return failure(e);
  }
}
