"use server";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { assertPermission } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { failure, fromZod, type ActionState } from "@/lib/action-state";
import { CUSTOMER_FIELDS, customerInput, nextCustomerCode } from "@/lib/customer-input";

export async function saveCustomer(id: string | null, _: ActionState, form: FormData): Promise<ActionState> {
  let newId = "";
  try {
    const me = await assertPermission("crm", id ? "edit" : "create");
    const parsed = customerInput.safeParse(Object.fromEntries(CUSTOMER_FIELDS.map((k) => [k, String(form.get(k) ?? "")])));
    if (!parsed.success) return fromZod(parsed.error);
    const data = parsed.data;
    if (data.ice) {
      const [dup] = await db.select({ id: schema.customer.id, code: schema.customer.code }).from(schema.customer).where(eq(schema.customer.ice, data.ice));
      if (dup && dup.id !== id) return { ok: false, fieldErrors: { ice: `Cet ICE est déjà celui du client ${dup.code}.` } };
    }
    if (data.categoryId) {
      const [c] = await db.select().from(schema.customerCategory).where(eq(schema.customerCategory.id, data.categoryId));
      if (!c) return { ok: false, fieldErrors: { categoryId: "Catégorie inconnue." } };
    }
    await db.transaction(async (tx) => {
      if (id) {
        const [before] = await tx.select().from(schema.customer).where(eq(schema.customer.id, id));
        if (!before) throw new Error("Client introuvable.");
        await tx
          .update(schema.customer)
          .set({ ...data, creditLimit: data.creditLimit == null ? null : String(data.creditLimit), discountPct: data.discountPct == null ? null : String(data.discountPct), updatedAt: new Date() })
          .where(eq(schema.customer.id, id));
        const changed = CUSTOMER_FIELDS.filter((k) => String(before[k] ?? "") !== String(data[k] ?? ""));
        await writeAudit(tx, me, {
          action: "update",
          entity: "customer",
          entityId: id,
          summary: `Client modifié : ${before.code} – ${data.name}`,
          before: Object.fromEntries(changed.map((k) => [k, before[k]])),
          after: Object.fromEntries(changed.map((k) => [k, data[k]])),
        });
      } else {
        newId = randomUUID();
        const code = await nextCustomerCode(tx);
        await tx.insert(schema.customer).values({ id: newId, code, ...data, creditLimit: data.creditLimit == null ? null : String(data.creditLimit), discountPct: data.discountPct == null ? null : String(data.discountPct) });
        await writeAudit(tx, me, { action: "create", entity: "customer", entityId: newId, summary: `Client créé : ${code} – ${data.name}` });
      }
    });
    revalidatePath("/crm/clients", "layout");
    if (id) return { ok: true, message: "Client enregistré." };
  } catch (e) {
    return failure(e);
  }
  redirect(`/crm/clients/${newId}`);
}

/** Un client ne se supprime pas : il se désactive (devis, commandes et factures restent). */
export async function setCustomerActive(id: string, active: boolean, _: ActionState, __: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("crm", "edit");
    await db.transaction(async (tx) => {
      const [c] = await tx.update(schema.customer).set({ active, updatedAt: new Date() }).where(eq(schema.customer.id, id)).returning();
      if (!c) throw new Error("Client introuvable.");
      await writeAudit(tx, me, { action: active ? "reactivate" : "deactivate", entity: "customer", entityId: id, summary: `Client ${active ? "réactivé" : "désactivé"} : ${c.code} – ${c.name}` });
    });
    revalidatePath("/crm/clients", "layout");
    return { ok: true, message: active ? "Client réactivé." : "Client désactivé : il ne sera plus proposé pour de nouveaux devis." };
  } catch (e) {
    return failure(e);
  }
}

const pct = z
  .string()
  .trim()
  .transform((v) => Number(v.replace(",", ".") || "0"))
  .pipe(z.number({ error: "Nombre attendu." }).min(0, "Entre 0 et 100.").max(100, "Entre 0 et 100."));

/** Remise de la catégorie (Q10) : réservée à la validation (direction). */
export async function setCategoryDiscount(id: number, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("crm", "validate");
    const p = pct.safeParse(String(form.get("discountPct") ?? ""));
    if (!p.success) return { ok: false, fieldErrors: { discountPct: p.error.issues[0].message } };
    await db.transaction(async (tx) => {
      const [before] = await tx.select().from(schema.customerCategory).where(eq(schema.customerCategory.id, id));
      if (!before) throw new Error("Catégorie introuvable.");
      await tx.update(schema.customerCategory).set({ discountPct: String(p.data) }).where(eq(schema.customerCategory.id, id));
      await writeAudit(tx, me, {
        action: "update",
        entity: "customer_category",
        entityId: String(id),
        summary: `Remise de la catégorie « ${before.name} » : ${before.discountPct} % → ${p.data} %`,
        before: { discountPct: before.discountPct },
        after: { discountPct: String(p.data) },
      });
    });
    revalidatePath("/crm/clients", "layout");
    return { ok: true, message: "Remise enregistrée." };
  } catch (e) {
    return failure(e);
  }
}

export async function addCustomerCategory(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("crm", "validate");
    const name = String(form.get("name") ?? "").trim();
    if (name.length < 2 || name.length > 80) return { ok: false, fieldErrors: { name: "Nom de 2 à 80 caractères." } };
    await db.transaction(async (tx) => {
      const [c] = await tx.insert(schema.customerCategory).values({ name }).onConflictDoNothing().returning();
      if (!c) throw new Error("Cette catégorie existe déjà.");
      await writeAudit(tx, me, { action: "create", entity: "customer_category", entityId: String(c.id), summary: `Catégorie de clients « ${name} » créée` });
    });
    revalidatePath("/crm/clients", "layout");
    return { ok: true, message: "Catégorie ajoutée." };
  } catch (e) {
    return failure(e);
  }
}
