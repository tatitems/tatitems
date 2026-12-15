"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/db";
import { assertPermission } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { failure, type ActionState } from "@/lib/action-state";
import { formatMoney } from "@/lib/purchase";
import { deleteUpload, saveUpload } from "@/lib/storage";
import { approveInvoice, cancelInvoice, createInvoice } from "@/lib/supplier-invoice";

const num = (max: number) =>
  z
    .string()
    .trim()
    .transform((v) => v.replace(/\s/g, "").replace(",", "."))
    .pipe(z.union([z.literal(""), z.string().regex(/^\d+(\.\d{1,6})?$/, "Nombre invalide.")]))
    .transform((v) => (v === "" ? 0 : Number(v)))
    .refine((v) => v <= max, "Nombre trop grand.");
const lineInput = z.object({
  orderLineId: z.number().int().positive(),
  quantity: num(1e9),
  unitPrice: num(1e10),
  discountPct: num(100),
  taxRate: num(100),
});

const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

/** Saisie d'une facture fournisseur : montants d'achat, donc droit « coûts » en plus des achats. */
async function accountant(action: "create" | "edit" | "validate") {
  const me = await assertPermission("purchases", action);
  if (!me.permissions.has("special:costs")) throw new Error("Les factures fournisseurs demandent le droit de voir les coûts.");
  return me;
}

export async function createInvoiceAction(orderId: number, _: ActionState, form: FormData): Promise<ActionState> {
  let newId = 0;
  let saved: string | null = null;
  try {
    const me = await accountant("create");
    let raw: unknown = [];
    try {
      raw = JSON.parse(s(form, "lines") || "[]");
    } catch {
      raw = [];
    }
    const parsed = z.array(lineInput).max(500).safeParse(raw);
    if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Saisie invalide." };
    const head = z
      .object({
        supplierRef: z.string().trim().min(1, "N° de facture obligatoire.").max(60),
        invoiceDate: z.iso.date("Date invalide."),
        dueDate: z.union([z.literal(""), z.iso.date("Date invalide.")]).transform((v) => v || null),
        exchangeRate: num(1e6).refine((v) => v > 0, "Taux obligatoire."),
        shippingCost: num(1e10),
        shippingTaxRate: num(100),
        notes: z.string().max(2000),
      })
      .safeParse(Object.fromEntries(["supplierRef", "invoiceDate", "dueDate", "exchangeRate", "shippingCost", "shippingTaxRate", "notes"].map((k) => [k, s(form, k)])));
    if (!head.success) {
      const fieldErrors: Record<string, string> = {};
      for (const i of head.error.issues) fieldErrors[String(i.path[0])] ??= i.message;
      return { ok: false, message: "Vérifiez les champs signalés.", fieldErrors };
    }
    const f = form.get("file");
    let file = null;
    if (f instanceof File && f.size > 0) {
      const u = await saveUpload(f);
      saved = u.key;
      file = { key: u.key, name: f.name.slice(0, 200), mime: u.mime, size: u.size };
    }

    await db.transaction(async (tx) => {
      const r = await createInvoice(tx, me, { orderId, ...head.data, lines: parsed.data, file });
      newId = r.invoice.id;
      const summary = `Facture ${r.invoice.number} (n° fournisseur ${r.invoice.supplierRef}) sur la commande ${r.order.number} : ${formatMoney(r.invoice.totalTtc, r.invoice.currency)} TTC ; ${r.gaps.length ? `${r.gaps.length} écart(s) à valider` : "rapprochement sans écart, bon à payer"}`;
      await writeAudit(tx, me, { action: "create", entity: "supplier_invoice", entityId: String(r.invoice.id), summary });
      await writeAudit(tx, me, { action: "invoice", entity: "purchase_order", entityId: String(orderId), summary });
    });
    revalidatePath("/achats", "layout");
  } catch (e) {
    if (saved) await deleteUpload(saved);
    return failure(e);
  }
  redirect(`/achats/factures/${newId}`);
}

export async function approveInvoiceAction(id: number, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await accountant("validate");
    const note = s(form, "note");
    if (note.length < 3) return { ok: false, message: "Vérifiez les champs signalés.", fieldErrors: { note: "Expliquez pourquoi l'écart est accepté." } };
    await db.transaction(async (tx) => {
      const inv = await approveInvoice(tx, me, id, note.slice(0, 500));
      await writeAudit(tx, me, { action: "approve", entity: "supplier_invoice", entityId: String(id), summary: `Facture ${inv.number} : écart accepté, bon à payer (${note.slice(0, 500)})` });
    });
    revalidatePath("/achats", "layout");
    return { ok: true, message: "Écart validé : la facture est bonne à payer." };
  } catch (e) {
    return failure(e);
  }
}

export async function cancelInvoiceAction(id: number, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await accountant("edit");
    const why = s(form, "why");
    if (why.length < 3) return { ok: false, message: "Vérifiez les champs signalés.", fieldErrors: { why: "Indiquez la raison de l'annulation." } };
    await db.transaction(async (tx) => {
      const inv = await cancelInvoice(tx, id, why.slice(0, 300));
      await writeAudit(tx, me, { action: "cancel", entity: "supplier_invoice", entityId: String(id), summary: `Facture ${inv.number} annulée : ${why.slice(0, 300)}` });
    });
    revalidatePath("/achats", "layout");
    return { ok: true, message: "Facture annulée." };
  } catch (e) {
    return failure(e);
  }
}
