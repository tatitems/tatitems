"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { assertPermission } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { failure, type ActionState } from "@/lib/action-state";
import { allocateAdvance, cancelPayment, createPayment, moveStatus } from "@/lib/customer-payment";
import { todayMorocco } from "@/lib/lots";
import { PAY_METHOD, PAY_STATUS, isPayMethod, type PayStatus } from "@/lib/payment-rules";

const s = (f: FormData, k: string) => String(f.get(k) ?? "");
const num = (v: string) => {
  const x = Number(v.replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(x) ? Math.round(x * 100) / 100 : NaN;
};

/** Les parts arrivent en champs « part-<id> » : une par facture à régler. */
function parts(form: FormData) {
  const out: { invoiceId: number; amount: number }[] = [];
  for (const [k, v] of form.entries()) {
    if (!k.startsWith("part-")) continue;
    const raw = String(v).trim();
    if (!raw) continue;
    const amount = num(raw);
    if (!(amount > 0)) throw new Error("Une part répartie est invalide.");
    out.push({ invoiceId: Number(k.slice(5)), amount });
  }
  return out;
}

export async function savePayment(_: ActionState, form: FormData): Promise<ActionState> {
  let newId = 0;
  try {
    const me = await assertPermission("payments", "create");
    const method = s(form, "method");
    const p = z
      .object({ customerId: z.string().min(1, "Choisissez le client."), accountId: z.number().int().positive("Choisissez le compte."), amount: z.number().positive("Le montant doit être positif.").max(1e9), date: z.iso.date("Date invalide."), reference: z.string().trim().max(100), notes: z.string().trim().max(1000) })
      .safeParse({ customerId: s(form, "customerId"), accountId: Number(s(form, "accountId")), amount: num(s(form, "amount")), date: s(form, "date"), reference: s(form, "reference"), notes: s(form, "notes") });
    if (!p.success) return { ok: false, message: p.error.issues[0]?.message ?? "Vérifiez les champs." };
    if (!isPayMethod(method)) return { ok: false, message: "Choisissez le moyen de paiement." };
    if (p.data.date > todayMorocco()) return { ok: false, message: "La date du paiement est dans le futur." };
    if ((method === "cheque" || method === "transfer") && !p.data.reference) return { ok: false, message: `Indiquez le numéro ${method === "cheque" ? "du chèque" : "du virement"}.` };
    await db.transaction(async (tx) => {
      const r = await createPayment(tx, me, { ...p.data, method, allocations: parts(form), force: form.get("force") === "on" });
      newId = r.payment.id;
      await writeAudit(tx, me, { action: "create", entity: "customer_payment", entityId: String(newId), summary: `Paiement ${r.payment.number} de ${p.data.amount.toFixed(2)} MAD (${PAY_METHOD[method]}) sur ${r.account.name}, ${r.allocated.toFixed(2)} MAD répartis` });
    });
    revalidatePath("/ventes", "layout");
    revalidatePath("/finance", "layout");
  } catch (e) {
    return failure(e);
  }
  redirect(`/finance/encaissements/${newId}`);
}

export async function allocateAction(id: number, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("payments", "edit");
    await db.transaction(async (tx) => {
      const pay = await allocateAdvance(tx, id, parts(form));
      await writeAudit(tx, me, { action: "allocate", entity: "customer_payment", entityId: String(id), summary: `Avance du paiement ${pay.number} affectée à des factures` });
    });
    revalidatePath("/ventes", "layout");
    revalidatePath("/finance", "layout");
    return { ok: true, message: "Répartition enregistrée." };
  } catch (e) {
    return failure(e);
  }
}

export async function moveStatusAction(id: number, to: PayStatus, _: ActionState, _form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("payments", "edit");
    await db.transaction(async (tx) => {
      const pay = await moveStatus(tx, id, to);
      await writeAudit(tx, me, { action: "status", entity: "customer_payment", entityId: String(id), summary: `Paiement ${pay.number} : ${PAY_STATUS[to].label}${to === "bounced" ? ", créance rouverte" : ""}` });
    });
    revalidatePath("/ventes", "layout");
    revalidatePath("/finance", "layout");
    return { ok: true, message: `Paiement : ${PAY_STATUS[to].label}.` };
  } catch (e) {
    return failure(e);
  }
}

export async function cancelPaymentAction(id: number, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("payments", "edit");
    const why = s(form, "why").trim();
    if (why.length < 3) return { ok: false, message: "Vérifiez les champs signalés.", fieldErrors: { why: "Indiquez la raison." } };
    await db.transaction(async (tx) => {
      const pay = await cancelPayment(tx, id, why);
      await writeAudit(tx, me, { action: "cancel", entity: "customer_payment", entityId: String(id), summary: `Paiement ${pay.number} annulé : ${why.slice(0, 300)}` });
    });
    revalidatePath("/ventes", "layout");
    revalidatePath("/finance", "layout");
    return { ok: true, message: "Paiement annulé." };
  } catch (e) {
    return failure(e);
  }
}

const accountInput = z.object({ name: z.string().trim().min(2, "Donnez un nom au compte.").max(80), kind: z.enum(["bank", "cash"]) });
export async function saveAccount(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("payments", "edit");
    const p = accountInput.safeParse({ name: s(form, "name"), kind: s(form, "kind") });
    if (!p.success) return { ok: false, message: p.error.issues[0]?.message ?? "Vérifiez les champs." };
    await db.transaction(async (tx) => {
      if ((await tx.select({ id: schema.paymentAccount.id }).from(schema.paymentAccount).where(eq(schema.paymentAccount.name, p.data.name))).length) throw new Error("Un compte porte déjà ce nom.");
      const [a] = await tx.insert(schema.paymentAccount).values(p.data).returning();
      await writeAudit(tx, me, { action: "create", entity: "payment_account", entityId: String(a.id), summary: `Compte « ${a.name} » créé (${a.kind === "cash" ? "caisse" : "banque"})` });
    });
    revalidatePath("/finance", "layout");
    return { ok: true, message: "Compte créé." };
  } catch (e) {
    return failure(e);
  }
}
