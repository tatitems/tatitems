"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/db";
import { assertPermission } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { failure, type ActionState } from "@/lib/action-state";
import { todayMorocco } from "@/lib/lots";
import { PAY_METHOD, isPayMethod } from "@/lib/payment-rules";
import { thresholdValue } from "@/lib/settings";
import { cancelSupplierPayment, createSupplierPayment, validateSupplierPayment } from "@/lib/supplier-payment";

const s = (f: FormData, k: string) => String(f.get(k) ?? "");
const num = (v: string) => {
  const x = Number(v.replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(x) ? Math.round(x * 1e6) / 1e6 : NaN;
};

export async function saveSupplierPayment(_: ActionState, form: FormData): Promise<ActionState> {
  let newId = 0;
  try {
    const me = await assertPermission("payments", "create");
    const method = s(form, "method");
    const p = z
      .object({ supplierId: z.string().min(1, "Choisissez le fournisseur."), accountId: z.number().int().positive("Choisissez le compte."), date: z.iso.date("Date invalide."), reference: z.string().trim().max(100), notes: z.string().trim().max(1000), exchangeRate: z.number().positive("Taux de change invalide.") })
      .safeParse({ supplierId: s(form, "supplierId"), accountId: Number(s(form, "accountId")), date: s(form, "date"), reference: s(form, "reference"), notes: s(form, "notes"), exchangeRate: num(s(form, "exchangeRate") || "1") });
    if (!p.success) return { ok: false, message: p.error.issues[0]?.message ?? "Vérifiez les champs." };
    if (!isPayMethod(method)) return { ok: false, message: "Choisissez le moyen de paiement." };
    if (p.data.date > todayMorocco()) return { ok: false, message: "La date du paiement est dans le futur." };
    const allocations: { invoiceId: number; amount: number }[] = [];
    for (const [k, v] of form.entries()) {
      if (!k.startsWith("part-") || !String(v).trim()) continue;
      const amount = num(String(v));
      if (!(amount > 0)) return { ok: false, message: "Une part réglée est invalide." };
      allocations.push({ invoiceId: Number(k.slice(5)), amount: Math.round(amount * 100) / 100 });
    }
    const threshold = await thresholdValue("supplier_payment", 20000);
    await db.transaction(async (tx) => {
      const r = await createSupplierPayment(tx, me, { ...p.data, method, allocations, threshold, force: form.get("force") === "on" });
      newId = r.payment.id;
      await writeAudit(tx, me, {
        action: "create",
        entity: "supplier_payment",
        entityId: String(newId),
        summary: `Paiement ${r.payment.number} de ${r.payment.amount} ${r.payment.currency} (${r.payment.amountMad} MAD, ${PAY_METHOD[method]}) à ${r.supplier.tradeName}${r.payment.status === "pending" ? ", en attente de validation" : ""}`,
      });
    });
    revalidatePath("/finance", "layout");
    revalidatePath("/achats", "layout");
  } catch (e) {
    return failure(e);
  }
  redirect("/finance/decaissements");
}

export async function validateAction(id: number, _: ActionState, _form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("payments", "validate");
    await db.transaction(async (tx) => {
      const pay = await validateSupplierPayment(tx, me, id, "");
      await writeAudit(tx, me, { action: "validate", entity: "supplier_payment", entityId: String(id), summary: `Paiement ${pay.number} validé (créé par ${pay.createdByName})` });
    });
    revalidatePath("/finance", "layout");
    revalidatePath("/achats", "layout");
    return { ok: true, message: "Paiement validé." };
  } catch (e) {
    return failure(e);
  }
}

export async function cancelSupplierPaymentAction(id: number, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("payments", "validate");
    const why = s(form, "why").trim();
    if (why.length < 3) return { ok: false, message: "Vérifiez les champs signalés.", fieldErrors: { why: "Indiquez la raison." } };
    await db.transaction(async (tx) => {
      const pay = await cancelSupplierPayment(tx, me, id, why);
      await writeAudit(tx, me, { action: "cancel", entity: "supplier_payment", entityId: String(id), summary: `Paiement ${pay.number} refusé ou annulé : ${why.slice(0, 300)}` });
    });
    revalidatePath("/finance", "layout");
    revalidatePath("/achats", "layout");
    return { ok: true, message: "Paiement annulé." };
  } catch (e) {
    return failure(e);
  }
}
