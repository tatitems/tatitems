"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/db";
import { assertPermission } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { failure, type ActionState } from "@/lib/action-state";
import { todayMorocco } from "@/lib/lots";
import { createCreditFromReturn, createCreditNote, createDeposit, createFromDeliveries, createProforma, deleteDraft, markInvoiceSent, saveDraft, validateInvoice } from "@/lib/sales-invoice";

const s = (f: FormData, k: string) => String(f.get(k) ?? "");
const date = z.iso.date("Date invalide.");

export async function saveInvoiceFromDeliveries(_: ActionState, form: FormData): Promise<ActionState> {
  let newId = 0;
  try {
    const me = await assertPermission("invoicing", "create");
    const p = z
      .object({ customerId: z.string().min(1, "Choisissez le client."), invoiceDate: date, notes: z.string().trim().max(1000), ids: z.array(z.number().int().positive()).min(1, "Choisissez au moins un bon de livraison.").max(50) })
      .safeParse({ customerId: s(form, "customerId"), invoiceDate: s(form, "invoiceDate"), notes: s(form, "notes"), ids: form.getAll("delivery").map(Number) });
    if (!p.success) return { ok: false, message: p.error.issues[0]?.message ?? "Vérifiez les champs." };
    if (p.data.invoiceDate > todayMorocco()) return { ok: false, message: "La date de la facture est dans le futur." };
    await db.transaction(async (tx) => {
      const r = await createFromDeliveries(tx, me, { customerId: p.data.customerId, deliveryIds: p.data.ids, invoiceDate: p.data.invoiceDate, notes: p.data.notes });
      newId = r.invoice.id;
      await writeAudit(tx, me, { action: "create", entity: "sales_invoice", entityId: String(r.invoice.id), summary: `Brouillon de facture de ${r.invoice.totalTtc} MAD TTC pour ${r.deliveries.map((d) => d.number).join(", ")}${r.deposits.length ? `, acompte déduit (${r.deposits.map((d) => d.number).join(", ")})` : ""}` });
    });
    revalidatePath("/ventes", "layout");
  } catch (e) {
    return failure(e);
  }
  redirect(`/ventes/factures/${newId}`);
}

/** Acompte (« deposit ») ou pro forma (« proforma ») à partir d'une commande. */
export async function invoiceFromOrder(orderId: number, kind: "deposit" | "proforma", _: ActionState, form: FormData): Promise<ActionState> {
  let newId = 0;
  try {
    const me = await assertPermission("invoicing", "create");
    const d = date.safeParse(s(form, "invoiceDate") || todayMorocco());
    if (!d.success) return { ok: false, message: "Date invalide." };
    if (d.data > todayMorocco()) return { ok: false, message: "La date de la facture est dans le futur." };
    await db.transaction(async (tx) => {
      const r = kind === "deposit" ? await createDeposit(tx, me, { orderId, invoiceDate: d.data }) : await createProforma(tx, me, { orderId, invoiceDate: d.data });
      newId = r.invoice.id;
      await writeAudit(tx, me, { action: "create", entity: "sales_invoice", entityId: String(newId), summary: `${kind === "deposit" ? "Brouillon de facture d'acompte" : "Brouillon de pro forma"} de la commande ${r.order.number} (${r.invoice.totalTtc} MAD TTC)` });
    });
    revalidatePath("/ventes", "layout");
  } catch (e) {
    return failure(e);
  }
  redirect(`/ventes/factures/${newId}`);
}

export async function saveInvoiceDraft(id: number, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("invoicing", "edit");
    const p = z
      .object({ invoiceDate: date, dueDate: date, paymentTerms: z.string().trim().max(300), paymentMethod: z.string().trim().max(100), notes: z.string().trim().max(1000) })
      .safeParse({ invoiceDate: s(form, "invoiceDate"), dueDate: s(form, "dueDate"), paymentTerms: s(form, "paymentTerms"), paymentMethod: s(form, "paymentMethod"), notes: s(form, "notes") });
    if (!p.success) return { ok: false, message: p.error.issues[0]?.message ?? "Vérifiez les champs." };
    if (p.data.invoiceDate > todayMorocco()) return { ok: false, message: "La date de la facture est dans le futur." };
    await db.transaction(async (tx) => {
      await saveDraft(tx, id, p.data);
      await writeAudit(tx, me, { action: "update", entity: "sales_invoice", entityId: String(id), summary: "Brouillon modifié" });
    });
    revalidatePath(`/ventes/factures/${id}`);
    return { ok: true, message: "Brouillon enregistré." };
  } catch (e) {
    return failure(e);
  }
}

export async function validateInvoiceAction(id: number, _: ActionState, _form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("invoicing", "validate");
    await db.transaction(async (tx) => {
      const inv = await validateInvoice(tx, me, id);
      await writeAudit(tx, me, { action: "validate", entity: "sales_invoice", entityId: String(id), summary: `${inv.kind === "proforma" ? "Pro forma" : "Facture"} ${inv.number} validée (${inv.totalTtc} MAD TTC)` });
    });
    revalidatePath("/ventes", "layout");
    return { ok: true, message: "Document validé : il ne se modifie plus." };
  } catch (e) {
    return failure(e);
  }
}

export async function sendInvoiceAction(id: number, _: ActionState, _form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("invoicing", "edit");
    await db.transaction(async (tx) => {
      const inv = await markInvoiceSent(tx, id);
      await writeAudit(tx, me, { action: "send", entity: "sales_invoice", entityId: String(id), summary: `Facture ${inv.number} marquée envoyée` });
    });
    revalidatePath("/ventes", "layout");
    return { ok: true, message: "Facture marquée envoyée." };
  } catch (e) {
    return failure(e);
  }
}

export async function deleteDraftAction(id: number, _: ActionState, _form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("invoicing", "delete");
    await db.transaction(async (tx) => {
      await deleteDraft(tx, id);
      await writeAudit(tx, me, { action: "delete", entity: "sales_invoice", entityId: String(id), summary: "Brouillon supprimé, bons de livraison libérés" });
    });
    revalidatePath("/ventes", "layout");
  } catch (e) {
    return failure(e);
  }
  redirect("/ventes/factures");
}

/** Avoir sur une facture : champs « qty-<ligne> » (quantités à créditer) et « reason ». */
export async function issueCreditNote(invoiceId: number, _: ActionState, form: FormData): Promise<ActionState> {
  let newId = 0;
  try {
    const me = await assertPermission("invoicing", "validate");
    const reason = s(form, "reason").trim();
    if (reason.length < 3) return { ok: false, message: "Vérifiez les champs signalés.", fieldErrors: { reason: "Indiquez le motif de l'avoir." } };
    const lines: { lineId: number; quantity: number }[] = [];
    for (const [k, v] of form.entries()) {
      if (!k.startsWith("qty-") || !String(v).trim()) continue;
      const quantity = Number(String(v).replace(",", "."));
      if (!(quantity > 0)) return { ok: false, message: "Une quantité à créditer est invalide." };
      lines.push({ lineId: Number(k.slice(4)), quantity });
    }
    await db.transaction(async (tx) => {
      const r = await createCreditNote(tx, me, { invoiceId, date: todayMorocco(), reason, lines });
      newId = r.creditNote.id;
      await writeAudit(tx, me, { action: "create", entity: "sales_invoice", entityId: String(newId), summary: `Avoir ${r.creditNote.number} de ${r.creditNote.totalTtc} MAD TTC sur ${r.invoice.number}${r.cancelled ? ", facture annulée par avoir" : ""} : ${reason.slice(0, 200)}` });
    });
    revalidatePath("/ventes", "layout");
    revalidatePath("/finance", "layout");
  } catch (e) {
    return failure(e);
  }
  redirect(`/ventes/factures/${newId}`);
}

/** Avoir d'un retour accepté, depuis la fiche du retour. */
export async function creditFromReturn(returnId: number, _: ActionState, _form: FormData): Promise<ActionState> {
  let newId = 0;
  try {
    const me = await assertPermission("invoicing", "validate");
    await db.transaction(async (tx) => {
      const r = await createCreditFromReturn(tx, me, returnId, todayMorocco());
      newId = r.creditNote.id;
      await writeAudit(tx, me, { action: "create", entity: "sales_invoice", entityId: String(newId), summary: `Avoir ${r.creditNote.number} de ${r.creditNote.totalTtc} MAD TTC sur ${r.invoice.number}, depuis un retour accepté` });
    });
    revalidatePath("/ventes", "layout");
    revalidatePath("/finance", "layout");
  } catch (e) {
    return failure(e);
  }
  redirect(`/ventes/factures/${newId}`);
}
