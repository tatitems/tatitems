"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema, type Tx } from "@/db";
import { assertPermission } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { failure, type ActionState } from "@/lib/action-state";
import { closeImportFile, reopenImportFile } from "@/lib/landed-cost";
import { COST_CATEGORIES, isCostCategory, METHOD_LABELS } from "@/lib/landed-cost-types";
import { nextDocumentNumber } from "@/lib/numbering";
import { formatMoney } from "@/lib/purchase";
import { moroccoYear } from "@/lib/stock-moves";
import { deleteUpload, saveUpload } from "@/lib/storage";

const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const money = z
  .string()
  .trim()
  .transform((v) => v.replace(/\s/g, "").replace(",", "."))
  .pipe(z.union([z.literal(""), z.string().regex(/^\d+(\.\d{1,2})?$/, "Montant invalide.")]))
  .transform((v) => (v === "" ? 0 : Number(v)))
  .refine((v) => v <= 1e11, "Montant trop grand.");

const headInput = z.object({
  label: z.string().trim().min(2, "Libellé obligatoire.").max(120),
  customsNumber: z.string().trim().max(60),
  customsDate: z.union([z.literal(""), z.iso.date("Date invalide.")]).transform((v) => v || null),
  method: z.enum(["value", "quantity"]),
  notes: z.string().trim().max(2000),
});

function fieldErrors(e: z.ZodError) {
  const out: Record<string, string> = {};
  for (const i of e.issues) out[String(i.path[0])] ??= i.message;
  return { ok: false as const, message: "Vérifiez les champs signalés.", fieldErrors: out };
}

/** Les dossiers d'import portent des coûts : droit Achats et droit « coûts ». */
async function costsUser(action: "create" | "edit" | "validate") {
  const me = await assertPermission("purchases", action);
  if (!me.permissions.has("special:costs")) throw new Error("Les dossiers d'import demandent le droit de voir les coûts.");
  return me;
}

async function openFile(tx: Tx, id: number) {
  const [f] = await tx.select().from(schema.importFile).where(eq(schema.importFile.id, id)).for("update");
  if (!f) throw new Error("Dossier introuvable.");
  if (f.status !== "open") throw new Error("Dossier clôturé : rouvrez-le pour le modifier.");
  return f;
}

const head = (form: FormData) => headInput.safeParse(Object.fromEntries(["label", "customsNumber", "customsDate", "method", "notes"].map((k) => [k, s(form, k)])));

export async function createImportFile(_: ActionState, form: FormData): Promise<ActionState> {
  let id = 0;
  try {
    const me = await costsUser("create");
    const p = head(form);
    if (!p.success) return fieldErrors(p.error);
    await db.transaction(async (tx) => {
      const number = await nextDocumentNumber(tx, "DIM", moroccoYear());
      const [f] = await tx.insert(schema.importFile).values({ number, ...p.data, createdBy: me.id, createdByName: me.name }).returning();
      id = f.id;
      await writeAudit(tx, me, { action: "create", entity: "import_file", entityId: String(id), summary: `Dossier d'import ${number} créé : ${p.data.label}` });
    });
    revalidatePath("/achats/imports");
  } catch (e) {
    return failure(e);
  }
  redirect(`/achats/imports/${id}`);
}

export async function updateImportFile(id: number, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await costsUser("edit");
    const p = head(form);
    if (!p.success) return fieldErrors(p.error);
    await db.transaction(async (tx) => {
      const before = await openFile(tx, id);
      await tx.update(schema.importFile).set(p.data).where(eq(schema.importFile.id, id));
      await writeAudit(tx, me, {
        action: "update",
        entity: "import_file",
        entityId: String(id),
        summary: `Dossier ${before.number} modifié (répartition : ${METHOD_LABELS[p.data.method].toLowerCase()})`,
        before: { label: before.label, customsNumber: before.customsNumber, customsDate: before.customsDate, method: before.method },
        after: { label: p.data.label, customsNumber: p.data.customsNumber, customsDate: p.data.customsDate, method: p.data.method },
      });
    });
    revalidatePath(`/achats/imports/${id}`);
    return { ok: true, message: "Dossier enregistré." };
  } catch (e) {
    return failure(e);
  }
}

export async function attachOrder(id: number, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await costsUser("edit");
    const orderId = Number(s(form, "orderId"));
    if (!Number.isInteger(orderId) || orderId <= 0) return { ok: false, fieldErrors: { orderId: "Choisissez une commande." } };
    await db.transaction(async (tx) => {
      const f = await openFile(tx, id);
      const [po] = await tx.select().from(schema.purchaseOrder).where(eq(schema.purchaseOrder.id, orderId));
      if (!po || ["draft", "pending", "cancelled"].includes(po.status)) throw new Error("Seule une commande validée se rattache à un dossier.");
      const [other] = await tx
        .select({ number: schema.importFile.number })
        .from(schema.importFileOrder)
        .innerJoin(schema.importFile, eq(schema.importFile.id, schema.importFileOrder.fileId))
        .where(eq(schema.importFileOrder.orderId, orderId));
      if (other) throw new Error(`La commande ${po.number} est déjà dans le dossier ${other.number}.`);
      await tx.insert(schema.importFileOrder).values({ orderId, fileId: id });
      await writeAudit(tx, me, { action: "attach", entity: "import_file", entityId: String(id), summary: `Commande ${po.number} rattachée au dossier ${f.number}` });
    });
    revalidatePath("/achats", "layout");
    return { ok: true, message: "Commande rattachée." };
  } catch (e) {
    return failure(e);
  }
}

export async function detachOrder(id: number, orderId: number, _prev: ActionState, _form: FormData): Promise<ActionState> {
  try {
    const me = await costsUser("edit");
    await db.transaction(async (tx) => {
      const f = await openFile(tx, id);
      const [po] = await tx.select({ number: schema.purchaseOrder.number }).from(schema.purchaseOrder).where(eq(schema.purchaseOrder.id, orderId));
      await tx.delete(schema.importFileOrder).where(and(eq(schema.importFileOrder.fileId, id), eq(schema.importFileOrder.orderId, orderId)));
      await writeAudit(tx, me, { action: "detach", entity: "import_file", entityId: String(id), summary: `Commande ${po?.number ?? orderId} retirée du dossier ${f.number}` });
    });
    revalidatePath("/achats", "layout");
    return { ok: true, message: "Commande retirée." };
  } catch (e) {
    return failure(e);
  }
}

const costInput = z.object({
  category: z.string().refine(isCostCategory, "Choisissez la nature des frais."),
  provider: z.string().trim().max(120),
  reference: z.string().trim().max(60),
  costDate: z.iso.date("Date invalide."),
  amountMad: money.refine((v) => v > 0, "Montant HT obligatoire."),
  taxMad: money,
});

export async function addCost(id: number, _: ActionState, form: FormData): Promise<ActionState> {
  let saved: string | null = null;
  try {
    const me = await costsUser("edit");
    const p = costInput.safeParse(Object.fromEntries(["category", "provider", "reference", "costDate", "amountMad", "taxMad"].map((k) => [k, s(form, k)])));
    if (!p.success) return fieldErrors(p.error);
    const file = form.get("file");
    let up = null;
    if (file instanceof File && file.size > 0) {
      const u = await saveUpload(file);
      saved = u.key;
      up = { fileKey: u.key, fileName: file.name.slice(0, 200), fileMime: u.mime };
    }
    await db.transaction(async (tx) => {
      const f = await openFile(tx, id);
      await tx.insert(schema.importCost).values({ fileId: id, ...p.data, amountMad: String(p.data.amountMad), taxMad: String(p.data.taxMad), ...up, createdByName: me.name });
      const label = COST_CATEGORIES[p.data.category as keyof typeof COST_CATEGORIES];
      await writeAudit(tx, me, {
        action: "add_cost",
        entity: "import_file",
        entityId: String(id),
        summary: `Frais ajoutés au dossier ${f.number} : ${label}${p.data.provider ? ` (${p.data.provider})` : ""}, ${formatMoney(p.data.amountMad, "MAD")} HT`,
      });
    });
    revalidatePath(`/achats/imports/${id}`);
    return { ok: true, message: "Frais ajoutés." };
  } catch (e) {
    if (saved) await deleteUpload(saved);
    return failure(e);
  }
}

export async function removeCost(id: number, costId: number, _prev: ActionState, _form: FormData): Promise<ActionState> {
  try {
    const me = await costsUser("edit");
    let key: string | null = null;
    await db.transaction(async (tx) => {
      const f = await openFile(tx, id);
      const [c] = await tx
        .delete(schema.importCost)
        .where(and(eq(schema.importCost.id, costId), eq(schema.importCost.fileId, id)))
        .returning();
      if (!c) throw new Error("Frais introuvables.");
      key = c.fileKey;
      await writeAudit(tx, me, {
        action: "remove_cost",
        entity: "import_file",
        entityId: String(id),
        summary: `Frais retirés du dossier ${f.number} : ${COST_CATEGORIES[c.category as keyof typeof COST_CATEGORIES] ?? c.category}, ${formatMoney(c.amountMad, "MAD")} HT`,
      });
    });
    if (key) await deleteUpload(key);
    revalidatePath(`/achats/imports/${id}`);
    return { ok: true, message: "Frais retirés." };
  } catch (e) {
    return failure(e);
  }
}

export async function closeFileAction(id: number, _prev: ActionState, _form: FormData): Promise<ActionState> {
  try {
    const me = await costsUser("edit");
    await db.transaction(async (tx) => {
      const r = await closeImportFile(tx, me, id);
      const detail = r.changes.map((c) => `${c.ref} ${c.before == null ? "—" : formatMoney(c.before, "MAD")} → ${c.after == null ? "—" : formatMoney(c.after, "MAD")}`).join(" ; ");
      await writeAudit(tx, me, {
        action: "close",
        entity: "import_file",
        entityId: String(id),
        summary: `Dossier ${r.file.number} clôturé : ${formatMoney(r.total, "MAD")} de frais répartis. Coût moyen : ${detail}`,
      });
    });
    revalidatePath("/achats", "layout");
    revalidatePath("/stock", "layout");
    revalidatePath("/catalogue", "layout");
    return { ok: true, message: "Frais répartis : coût de revient et coût du stock mis à jour." };
  } catch (e) {
    return failure(e);
  }
}

export async function reopenFileAction(id: number, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await costsUser("validate");
    const why = s(form, "why");
    if (why.length < 3) return { ok: false, message: "Vérifiez les champs signalés.", fieldErrors: { why: "Indiquez la raison." } };
    await db.transaction(async (tx) => {
      const f = await reopenImportFile(tx, id);
      await writeAudit(tx, me, { action: "reopen", entity: "import_file", entityId: String(id), summary: `Dossier ${f.number} rouvert, répartition annulée : ${why.slice(0, 300)}` });
    });
    revalidatePath("/achats", "layout");
    revalidatePath("/stock", "layout");
    revalidatePath("/catalogue", "layout");
    return { ok: true, message: "Dossier rouvert : la répartition est retirée du coût du stock." };
  } catch (e) {
    return failure(e);
  }
}
