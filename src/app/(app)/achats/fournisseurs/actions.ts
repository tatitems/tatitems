"use server";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, desc, eq, like } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { assertPermission } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { failure, fromZod, type ActionState } from "@/lib/action-state";
import { isCountry, isValidIban, isValidRib } from "@/lib/countries";
import { deleteUpload, saveUpload } from "@/lib/storage";

const txt = (max: number) => z.string().trim().max(max, `${max} caractères au plus.`);
const optInt = (max: number) =>
  z
    .string()
    .trim()
    .transform((v) => (v === "" ? null : Number(v)))
    .pipe(z.number({ error: "Nombre entier attendu." }).int("Nombre entier attendu.").min(0).max(max).nullable());
const optEmail = z.union([z.literal(""), z.email("Email invalide.").max(160)]);

const supplierInput = z
  .object({
    tradeName: z.string().trim().min(2, "Nom commercial obligatoire.").max(160),
    legalName: txt(200),
    country: z.string().refine(isCountry, "Pays inconnu."),
    address: txt(500),
    city: txt(100),
    phone: txt(40),
    email: optEmail,
    website: txt(200),
    contactName: txt(120),
    contactPhone: txt(40),
    contactEmail: optEmail,
    ice: z.string().trim().regex(/^(\d{15})?$/, "L'ICE compte 15 chiffres."),
    taxId: z.string().trim().regex(/^\d{0,10}$/, "L'IF ne contient que des chiffres."),
    rc: txt(40),
    paymentTerms: txt(300),
    paymentDays: optInt(365),
    currency: z.string().min(3, "Devise obligatoire."),
    bankName: txt(120),
    iban: z
      .string()
      .transform((v) => v.replace(/\s/g, "").toUpperCase())
      .refine((v) => v === "" || isValidIban(v) || isValidRib(v), "IBAN ou RIB invalide (clé de contrôle fausse)."),
    swift: z
      .string()
      .transform((v) => v.replace(/\s/g, "").toUpperCase())
      .refine((v) => v === "" || /^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(v), "Code SWIFT/BIC : 8 ou 11 caractères."),
    docLanguage: z.enum(["", "fr", "en"]),
    leadTimeDays: optInt(730),
    notes: txt(5000),
  })
  .transform((s) => ({ ...s, docLanguage: s.docLanguage || (s.country === "MA" ? "fr" : "en") }));

const FIELDS = Object.keys(supplierInput.in.shape) as (keyof typeof supplierInput.in.shape)[];

async function nextCode(tx: Pick<typeof db, "select">) {
  const [last] = await tx
    .select({ code: schema.supplier.code })
    .from(schema.supplier)
    .where(like(schema.supplier.code, "FRS-%"))
    .orderBy(desc(schema.supplier.code))
    .limit(1);
  const n = last ? Number(last.code.slice(4)) + 1 : 1;
  return `FRS-${String(n).padStart(4, "0")}`;
}

export async function saveSupplier(id: string | null, _: ActionState, form: FormData): Promise<ActionState> {
  let newId = "";
  try {
    const me = await assertPermission("purchases", id ? "edit" : "create");
    const parsed = supplierInput.safeParse(Object.fromEntries(FIELDS.map((k) => [k, String(form.get(k) ?? "")])));
    if (!parsed.success) return fromZod(parsed.error);
    const data = parsed.data;

    const [cur] = await db.select().from(schema.currency).where(and(eq(schema.currency.code, data.currency), eq(schema.currency.active, true)));
    if (!cur) return { ok: false, fieldErrors: { currency: "Devise inconnue ou désactivée." } };
    if (data.ice) {
      const [dup] = await db.select({ id: schema.supplier.id, code: schema.supplier.code }).from(schema.supplier).where(eq(schema.supplier.ice, data.ice));
      if (dup && dup.id !== id) return { ok: false, fieldErrors: { ice: `Cet ICE est déjà celui du fournisseur ${dup.code}.` } };
    }

    await db.transaction(async (tx) => {
      if (id) {
        const [before] = await tx.select().from(schema.supplier).where(eq(schema.supplier.id, id));
        if (!before) throw new Error("Fournisseur introuvable.");
        await tx.update(schema.supplier).set({ ...data, updatedAt: new Date() }).where(eq(schema.supplier.id, id));
        const changed = Object.fromEntries(FIELDS.filter((k) => before[k] !== data[k]).map((k) => [k, data[k]]));
        await writeAudit(tx, me, {
          action: "update",
          entity: "supplier",
          entityId: id,
          summary: `Fournisseur modifié : ${before.code} – ${data.tradeName}`,
          before: Object.fromEntries(Object.keys(changed).map((k) => [k, before[k as keyof typeof before]])),
          after: changed,
        });
      } else {
        newId = randomUUID();
        const code = await nextCode(tx);
        await tx.insert(schema.supplier).values({ id: newId, code, ...data });
        await writeAudit(tx, me, { action: "create", entity: "supplier", entityId: newId, summary: `Fournisseur créé : ${code} – ${data.tradeName}` });
      }
    });
    revalidatePath("/achats/fournisseurs", "layout");
    if (id) return { ok: true, message: "Fournisseur enregistré." };
  } catch (e) {
    return failure(e);
  }
  redirect(`/achats/fournisseurs/${newId}`);
}

/** Un fournisseur ne se supprime pas : il se désactive (son historique d'achats reste). */
export async function setSupplierActive(id: string, active: boolean, _: ActionState, __: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("purchases", "edit");
    await db.transaction(async (tx) => {
      const [s] = await tx.update(schema.supplier).set({ active, updatedAt: new Date() }).where(eq(schema.supplier.id, id)).returning();
      if (!s) throw new Error("Fournisseur introuvable.");
      await writeAudit(tx, me, {
        action: active ? "reactivate" : "deactivate",
        entity: "supplier",
        entityId: id,
        summary: `Fournisseur ${active ? "réactivé" : "désactivé"} : ${s.code} – ${s.tradeName}`,
      });
    });
    revalidatePath("/achats/fournisseurs", "layout");
    return { ok: true, message: active ? "Fournisseur réactivé." : "Fournisseur désactivé : il ne sera plus proposé dans les nouvelles commandes." };
  } catch (e) {
    return failure(e);
  }
}

export async function uploadSupplierFiles(supplierId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const saved: string[] = [];
  try {
    const me = await assertPermission("purchases", "edit");
    const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
    if (!files.length) return { ok: false, fieldErrors: { files: "Choisissez au moins un fichier." } };
    if (files.length > 10) return { ok: false, fieldErrors: { files: "10 fichiers au plus à la fois." } };
    const [s] = await db.select({ code: schema.supplier.code }).from(schema.supplier).where(eq(schema.supplier.id, supplierId));
    if (!s) throw new Error("Fournisseur introuvable.");

    const rows: (typeof schema.supplierFile.$inferInsert)[] = [];
    for (const f of files) {
      const u = await saveUpload(f);
      saved.push(u.key);
      rows.push({ id: randomUUID(), supplierId, kind: u.kind, name: f.name.slice(0, 200), mime: u.mime, size: u.size, storageKey: u.key, createdBy: me.id });
    }
    await db.transaction(async (tx) => {
      await tx.insert(schema.supplierFile).values(rows);
      await writeAudit(tx, me, {
        action: "attach",
        entity: "supplier",
        entityId: supplierId,
        summary: `${rows.length} document(s) ajouté(s) au fournisseur ${s.code} : ${rows.map((r) => r.name).join(", ")}`,
      });
    });
    revalidatePath(`/achats/fournisseurs/${supplierId}`);
    return { ok: true, message: `${rows.length} document(s) ajouté(s).` };
  } catch (e) {
    for (const k of saved) await deleteUpload(k);
    return failure(e);
  }
}

export async function deleteSupplierFile(fileId: string, _: ActionState, __: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("purchases", "edit");
    const [f] = await db.select().from(schema.supplierFile).where(eq(schema.supplierFile.id, fileId));
    if (!f) return { ok: false, message: "Document introuvable." };
    await db.transaction(async (tx) => {
      await tx.delete(schema.supplierFile).where(eq(schema.supplierFile.id, fileId));
      await writeAudit(tx, me, { action: "detach", entity: "supplier", entityId: f.supplierId, summary: `Document retiré : ${f.name}`, before: { name: f.name, size: f.size } });
    });
    await deleteUpload(f.storageKey);
    revalidatePath(`/achats/fournisseurs/${f.supplierId}`);
    return { ok: true };
  } catch (e) {
    return failure(e);
  }
}
