"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { assertPermission } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { failure, type ActionState } from "@/lib/action-state";
import { EXPENSE_EDITABLE, payStatus, type ExpenseStatus } from "@/lib/expense-types";
import { deleteExpensePayment, nextExpenseNumber, recordExpensePayment } from "@/lib/expenses";
import { todayMorocco } from "@/lib/lots";
import { formatMoney } from "@/lib/purchase";
import { thresholdValue } from "@/lib/settings";
import { deleteUpload, saveUpload } from "@/lib/storage";

const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const money = z
  .string()
  .trim()
  .transform((v) => v.replace(/\s/g, "").replace(",", "."))
  .pipe(z.union([z.literal(""), z.string().regex(/^\d+(\.\d{1,2})?$/, "Montant invalide.")]))
  .transform((v) => (v === "" ? 0 : Number(v)))
  .refine((v) => v <= 1e11, "Montant trop grand.");
const optionalId = z.union([z.literal(""), z.string().max(80)]).transform((v) => v || null);

function invalid(e: z.ZodError) {
  const fieldErrors: Record<string, string> = {};
  for (const i of e.issues) fieldErrors[String(i.path[0])] ??= i.message;
  return { ok: false as const, message: "Vérifiez les champs signalés.", fieldErrors };
}
const pick = (form: FormData, keys: string[]) => Object.fromEntries(keys.map((k) => [k, s(form, k)]));
const money2 = (n: number) => formatMoney(n, "MAD");

const expenseInput = z
  .object({
    label: z.string().trim().min(2, "Intitulé obligatoire.").max(160),
    categoryId: z.coerce.number().int().positive("Choisissez une catégorie."),
    payee: z.string().trim().max(160),
    supplierId: optionalId,
    expenseDate: z.iso.date("Date invalide."),
    dueDate: z.union([z.literal(""), z.iso.date("Date invalide.")]).transform((v) => v || null),
    amountHt: money.refine((v) => v > 0, "Montant HT obligatoire."),
    taxAmount: money,
    paymentMethod: optionalId,
    responsibleId: optionalId,
    comment: z.string().trim().max(2000),
  })
  .refine((v) => v.expenseDate <= todayMorocco(), { path: ["expenseDate"], message: "Date dans le futur." })
  .refine((v) => !v.dueDate || v.dueDate >= v.expenseDate, { path: ["dueDate"], message: "L'échéance précède la date de dépense." })
  .refine((v) => v.payee || v.supplierId, { path: ["payee"], message: "Indiquez le fournisseur ou le bénéficiaire." });
const EXPENSE_KEYS = ["label", "categoryId", "payee", "supplierId", "expenseDate", "dueDate", "amountHt", "taxAmount", "paymentMethod", "responsibleId", "comment"];

async function responsibleName(id: string | null, fallback: { id: string; name: string }) {
  if (!id) return { id: fallback.id, name: fallback.name };
  const [u] = await db.select({ id: schema.user.id, name: schema.user.name }).from(schema.user).where(eq(schema.user.id, id));
  if (!u) throw new Error("Responsable inconnu.");
  return u;
}

/** Création (id null) ou modification d'une charge non soldée. */
export async function saveExpense(id: number | null, _: ActionState, form: FormData): Promise<ActionState> {
  let newId = id ?? 0;
  let saved: string | null = null;
  let old: string | null = null;
  try {
    const me = await assertPermission("expenses", id ? "edit" : "create");
    const p = expenseInput.safeParse(pick(form, EXPENSE_KEYS));
    if (!p.success) return invalid(p.error);
    const v = p.data;
    const resp = await responsibleName(v.responsibleId, me);
    const ttc = r2(v.amountHt + v.taxAmount);
    const f = form.get("file");
    let up: { fileKey: string; fileName: string; fileMime: string } | null = null;
    if (f instanceof File && f.size > 0) {
      const u = await saveUpload(f);
      saved = u.key;
      up = { fileKey: u.key, fileName: f.name.slice(0, 200), fileMime: u.mime };
    }
    const values = {
      label: v.label,
      categoryId: v.categoryId,
      payee: v.payee,
      supplierId: v.supplierId,
      expenseDate: v.expenseDate,
      dueDate: v.dueDate,
      amountHt: String(v.amountHt),
      taxAmount: String(v.taxAmount),
      amountTtc: String(ttc),
      paymentMethod: v.paymentMethod,
      responsibleId: resp.id,
      responsibleName: resp.name,
      comment: v.comment,
      ...up,
    };
    await db.transaction(async (tx) => {
      const [cat] = await tx.select().from(schema.expenseCategory).where(eq(schema.expenseCategory.id, v.categoryId));
      if (!cat) throw new Error("Catégorie inconnue.");
      if (id) {
        const [before] = await tx.select().from(schema.expense).where(eq(schema.expense.id, id)).for("update");
        if (!before) throw new Error("Charge introuvable.");
        if (!EXPENSE_EDITABLE.includes(before.status as ExpenseStatus)) throw new Error("Une charge payée ou annulée ne se modifie plus.");
        if (ttc < Number(before.paidAmount)) throw new Error(`Le TTC ne peut pas être inférieur au montant déjà payé (${money2(Number(before.paidAmount))}).`);
        old = up ? before.fileKey : null;
        await tx
          .update(schema.expense)
          .set({ ...values, status: payStatus(ttc, Number(before.paidAmount)), updatedAt: new Date() })
          .where(eq(schema.expense.id, id));
        await writeAudit(tx, me, {
          action: "update",
          entity: "expense",
          entityId: String(id),
          summary: `Charge ${before.number} modifiée : ${v.label}, ${money2(ttc)} TTC`,
          before: { label: before.label, amountHt: before.amountHt, taxAmount: before.taxAmount, expenseDate: before.expenseDate, categoryId: before.categoryId },
          after: { label: v.label, amountHt: String(v.amountHt), taxAmount: String(v.taxAmount), expenseDate: v.expenseDate, categoryId: v.categoryId },
        });
      } else {
        const number = await nextExpenseNumber(tx, v.expenseDate);
        const [e] = await tx
          .insert(schema.expense)
          .values({ number, ...values, createdBy: me.id, createdByName: me.name })
          .returning();
        newId = e.id;
        await writeAudit(tx, me, { action: "create", entity: "expense", entityId: String(e.id), summary: `Charge ${number} : ${v.label} (${cat.name}), ${money2(ttc)} TTC` });
      }
    });
    if (old) await deleteUpload(old);
    revalidatePath("/finance/charges", "layout");
  } catch (e) {
    if (saved) await deleteUpload(saved);
    return failure(e);
  }
  redirect(`/finance/charges/${newId}`);
}

export async function cancelExpense(id: number, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("expenses", "edit");
    const why = s(form, "why");
    if (why.length < 3) return { ok: false, message: "Vérifiez les champs signalés.", fieldErrors: { why: "Indiquez la raison." } };
    await db.transaction(async (tx) => {
      const [e] = await tx.select().from(schema.expense).where(eq(schema.expense.id, id)).for("update");
      if (!e || e.status === "cancelled") throw new Error("Charge introuvable ou déjà annulée.");
      if (Number(e.paidAmount) > 0) throw new Error("Supprimez d'abord les règlements de cette charge.");
      await tx.update(schema.expense).set({ status: "cancelled", cancelledAt: new Date(), cancelReason: why.slice(0, 300), updatedAt: new Date() }).where(eq(schema.expense.id, id));
      await writeAudit(tx, me, { action: "cancel", entity: "expense", entityId: String(id), summary: `Charge ${e.number} annulée : ${why.slice(0, 300)}` });
    });
    revalidatePath("/finance/charges", "layout");
    return { ok: true, message: "Charge annulée." };
  } catch (e) {
    return failure(e);
  }
}

const paymentInput = z.object({
  paidOn: z.iso.date("Date invalide."),
  amount: money.refine((v) => v > 0, "Montant obligatoire."),
  method: z.string().min(1, "Choisissez le moyen de paiement."),
  reference: z.string().trim().max(80),
});

export async function addExpensePayment(id: number, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("expenses", "edit");
    const p = paymentInput.safeParse(pick(form, ["paidOn", "amount", "method", "reference"]));
    if (!p.success) return invalid(p.error);
    const limit = await thresholdValue("cash_expense", 5000);
    let alert = false;
    await db.transaction(async (tx) => {
      const r = await recordExpensePayment(tx, me, id, p.data, limit);
      alert = r.cashAlert;
      await writeAudit(tx, me, {
        action: "pay",
        entity: "expense",
        entityId: String(id),
        summary: `Règlement de ${money2(p.data.amount)} sur la charge ${r.expense.number} (${p.data.method}${p.data.reference ? ` ${p.data.reference}` : ""})${r.cashAlert ? ` ; alerte : ${money2(r.cash)} payés en espèces, au-delà du plafond de ${money2(limit)}` : ""}`,
      });
    });
    revalidatePath("/finance/charges", "layout");
    return alert
      ? { ok: true, message: `Règlement enregistré. Attention : plus de ${money2(limit)} payés en espèces sur cette charge, la dépense risque de ne plus être déductible.` }
      : { ok: true, message: "Règlement enregistré." };
  } catch (e) {
    return failure(e);
  }
}

export async function removeExpensePayment(id: number, paymentId: number, _: ActionState, _form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("expenses", "edit");
    const limit = await thresholdValue("cash_expense", 5000);
    await db.transaction(async (tx) => {
      const r = await deleteExpensePayment(tx, id, paymentId, limit);
      await writeAudit(tx, me, {
        action: "unpay",
        entity: "expense",
        entityId: String(id),
        summary: `Règlement de ${money2(Number(r.payment.amount))} du ${r.payment.paidOn} supprimé de la charge ${r.expense.number}`,
      });
    });
    revalidatePath("/finance/charges", "layout");
    return { ok: true, message: "Règlement supprimé." };
  } catch (e) {
    return failure(e);
  }
}

const recurringInput = z
  .object({
    label: z.string().trim().min(2, "Intitulé obligatoire.").max(160),
    categoryId: z.coerce.number().int().positive("Choisissez une catégorie."),
    payee: z.string().trim().max(160),
    supplierId: optionalId,
    amountHt: money.refine((v) => v > 0, "Montant HT obligatoire."),
    taxAmount: money,
    paymentMethod: optionalId,
    dayOfMonth: z.coerce.number().int().min(1, "Jour de 1 à 28.").max(28, "Jour de 1 à 28."),
    startMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Mois invalide."),
    endMonth: z.union([z.literal(""), z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Mois invalide.")]).transform((v) => v || null),
    comment: z.string().trim().max(2000),
  })
  .refine((v) => !v.endMonth || v.endMonth >= v.startMonth, { path: ["endMonth"], message: "Le dernier mois précède le premier." })
  .refine((v) => v.payee || v.supplierId, { path: ["payee"], message: "Indiquez le fournisseur ou le bénéficiaire." });

export async function createRecurring(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("expenses", "create");
    const p = recurringInput.safeParse(pick(form, ["label", "categoryId", "payee", "supplierId", "amountHt", "taxAmount", "paymentMethod", "dayOfMonth", "startMonth", "endMonth", "comment"]));
    if (!p.success) return invalid(p.error);
    const v = p.data;
    await db.transaction(async (tx) => {
      const [r] = await tx
        .insert(schema.recurringExpense)
        .values({ ...v, amountHt: String(v.amountHt), taxAmount: String(v.taxAmount), createdByName: me.name })
        .returning();
      await writeAudit(tx, me, {
        action: "create",
        entity: "recurring_expense",
        entityId: String(r.id),
        summary: `Charge récurrente « ${v.label} » : ${money2(r2(v.amountHt + v.taxAmount))} TTC le ${v.dayOfMonth} de chaque mois, à partir de ${v.startMonth}${v.endMonth ? ` jusqu'à ${v.endMonth}` : ""}`,
      });
    });
    revalidatePath("/finance/charges", "layout");
    return { ok: true, message: "Charge récurrente créée : les mois échus sont générés à l'ouverture de la liste des charges." };
  } catch (e) {
    return failure(e);
  }
}

export async function toggleRecurring(id: number, _: ActionState, _form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("expenses", "edit");
    await db.transaction(async (tx) => {
      const [r] = await tx.select().from(schema.recurringExpense).where(eq(schema.recurringExpense.id, id));
      if (!r) throw new Error("Charge récurrente introuvable.");
      await tx.update(schema.recurringExpense).set({ active: !r.active }).where(eq(schema.recurringExpense.id, id));
      await writeAudit(tx, me, { action: r.active ? "deactivate" : "activate", entity: "recurring_expense", entityId: String(id), summary: `Charge récurrente « ${r.label} » ${r.active ? "arrêtée" : "réactivée"}` });
    });
    revalidatePath("/finance/charges", "layout");
    return { ok: true };
  } catch (e) {
    return failure(e);
  }
}

export async function addCategory(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("expenses", "edit");
    const name = s(form, "name");
    if (name.length < 2 || name.length > 80) return { ok: false, message: "Vérifiez les champs signalés.", fieldErrors: { name: "Nom de 2 à 80 caractères." } };
    await db.transaction(async (tx) => {
      const [c] = await tx.insert(schema.expenseCategory).values({ name }).onConflictDoNothing().returning();
      if (!c) throw new Error("Cette catégorie existe déjà.");
      await writeAudit(tx, me, { action: "create", entity: "expense_category", entityId: String(c.id), summary: `Catégorie de charges « ${name} » créée` });
    });
    revalidatePath("/finance/charges", "layout");
    return { ok: true, message: "Catégorie ajoutée." };
  } catch (e) {
    return failure(e);
  }
}

export async function toggleCategory(id: number, _: ActionState, _form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("expenses", "edit");
    await db.transaction(async (tx) => {
      const [c] = await tx.select().from(schema.expenseCategory).where(eq(schema.expenseCategory.id, id));
      if (!c) throw new Error("Catégorie introuvable.");
      await tx.update(schema.expenseCategory).set({ active: !c.active }).where(eq(schema.expenseCategory.id, id));
      await writeAudit(tx, me, { action: c.active ? "deactivate" : "activate", entity: "expense_category", entityId: String(id), summary: `Catégorie de charges « ${c.name} » ${c.active ? "désactivée" : "réactivée"}` });
    });
    revalidatePath("/finance/charges", "layout");
    return { ok: true };
  } catch (e) {
    return failure(e);
  }
}
