import { and, eq, inArray, ne, sql } from "drizzle-orm";
import type { Tx } from "@/db";
import * as schema from "@/db/schema";
import { nextDocumentNumber } from "@/lib/numbering";
import { canMove, checkAllocations, counts, initialStatus, type PayMethod, type PayStatus } from "@/lib/payment-rules";
import { moroccoYear } from "@/lib/stock-moves";

type Me = { id: string; name: string };
const c = (n: number) => Math.round(n * 100) / 100;

/** Signalé avant d'enregistrer un paiement de même montant, même client et même référence (SFD 11). */
export class DuplicatePayment extends Error {
  constructor(public number: string) {
    super(`Doublon possible : le paiement ${number} a le même client, le même montant et la même référence.`);
  }
}

/** Recalcule le montant réglé de chaque facture d'après les paiements qui comptent. */
export async function recomputePaid(tx: Tx, invoiceIds: number[]) {
  for (const id of [...new Set(invoiceIds)]) {
    const [r] = await tx
      .select({ v: sql<string>`coalesce(sum(${schema.paymentAllocation.amount}), 0)` })
      .from(schema.paymentAllocation)
      .innerJoin(schema.customerPayment, eq(schema.customerPayment.id, schema.paymentAllocation.paymentId))
      .where(and(eq(schema.paymentAllocation.invoiceId, id), ne(schema.customerPayment.status, "bounced"), ne(schema.customerPayment.status, "cancelled")));
    const [cr] = await tx
      .select({ v: sql<string>`coalesce(sum(${schema.salesInvoice.totalTtc}), 0)` })
      .from(schema.salesInvoice)
      .where(and(eq(schema.salesInvoice.originId, id), eq(schema.salesInvoice.kind, "credit_note")));
    await tx.update(schema.salesInvoice).set({ paidAmount: String(c(Number(r.v) + Number(cr.v))), updatedAt: new Date() }).where(eq(schema.salesInvoice.id, id));
  }
}

async function invoicesFor(tx: Tx, customerId: string, ids: number[]) {
  if (!ids.length) return [];
  const rows = await tx.select().from(schema.salesInvoice).where(inArray(schema.salesInvoice.id, ids)).for("update");
  if (rows.length !== new Set(ids).size) throw new Error("Facture introuvable.");
  for (const i of rows) {
    if (i.customerId !== customerId) throw new Error(`${i.number ?? "Brouillon"} n'est pas une facture de ce client.`);
    if (i.kind !== "invoice" || !i.number || (i.status !== "validated" && i.status !== "sent")) throw new Error(`${i.number ?? "Ce document"} ne peut pas être réglé (facture validée requise).`);
  }
  return rows;
}

export async function createPayment(
  tx: Tx,
  me: Me,
  input: { customerId: string; accountId: number; method: PayMethod; amount: number; date: string; reference: string; notes: string; allocations: { invoiceId: number; amount: number }[]; force?: boolean },
) {
  if (!(input.amount > 0)) throw new Error("Le montant doit être positif.");
  const [cu] = await tx.select().from(schema.customer).where(eq(schema.customer.id, input.customerId));
  if (!cu) throw new Error("Client inconnu.");
  const [acc] = await tx.select().from(schema.paymentAccount).where(eq(schema.paymentAccount.id, input.accountId));
  if (!acc || !acc.active) throw new Error("Compte inconnu ou désactivé.");
  if (input.method === "cash" && acc.kind !== "cash") throw new Error("Un paiement en espèces va dans une caisse.");
  if (input.method !== "cash" && acc.kind === "cash") throw new Error("Ce moyen de paiement va sur un compte bancaire, pas en caisse.");
  const ref = input.reference.trim();
  if (ref && !input.force) {
    const [dup] = await tx
      .select({ n: schema.customerPayment.number })
      .from(schema.customerPayment)
      .where(and(eq(schema.customerPayment.customerId, input.customerId), eq(schema.customerPayment.amount, input.amount.toFixed(2)), eq(schema.customerPayment.reference, ref), ne(schema.customerPayment.status, "cancelled")));
    if (dup) throw new DuplicatePayment(dup.n);
  }
  const invs = await invoicesFor(tx, input.customerId, input.allocations.map((a) => a.invoiceId));
  const byId = new Map(invs.map((i) => [i.id, i]));
  const parts = input.allocations.map((a) => {
    const i = byId.get(a.invoiceId)!;
    return { invoiceId: a.invoiceId, amount: a.amount, left: c(Number(i.totalTtc) - Number(i.paidAmount)), label: i.number! };
  });
  checkAllocations(input.amount, parts);
  const number = await nextDocumentNumber(tx, "REC", moroccoYear());
  const [pay] = await tx
    .insert(schema.customerPayment)
    .values({ number, customerId: input.customerId, accountId: input.accountId, method: input.method, status: initialStatus(input.method), amount: input.amount.toFixed(2), paymentDate: input.date, reference: ref, notes: input.notes, createdBy: me.id, createdByName: me.name })
    .returning();
  if (parts.length) await tx.insert(schema.paymentAllocation).values(parts.map((p) => ({ paymentId: pay.id, invoiceId: p.invoiceId, amount: p.amount.toFixed(2) })));
  await recomputePaid(tx, parts.map((p) => p.invoiceId));
  return { payment: pay, account: acc, allocated: parts.reduce((s, p) => c(s + p.amount), 0) };
}

/** Affecte l'avance restante d'un paiement à d'autres factures. */
export async function allocateAdvance(tx: Tx, id: number, allocations: { invoiceId: number; amount: number }[]) {
  const [pay] = await tx.select().from(schema.customerPayment).where(eq(schema.customerPayment.id, id)).for("update");
  if (!pay) throw new Error("Paiement introuvable.");
  if (!counts(pay.status)) throw new Error("Ce paiement est annulé ou impayé : il ne règle rien.");
  const existing = await tx.select().from(schema.paymentAllocation).where(eq(schema.paymentAllocation.paymentId, id));
  const used = existing.reduce((s, a) => c(s + Number(a.amount)), 0);
  const free = c(Number(pay.amount) - used);
  if (free <= 0) throw new Error("Ce paiement est déjà réparti en totalité.");
  const invs = await invoicesFor(tx, pay.customerId, allocations.map((a) => a.invoiceId));
  const byId = new Map(invs.map((i) => [i.id, i]));
  const parts = allocations.map((a) => {
    const i = byId.get(a.invoiceId)!;
    return { invoiceId: a.invoiceId, amount: a.amount, left: c(Number(i.totalTtc) - Number(i.paidAmount)), label: i.number! };
  });
  if (!parts.length) throw new Error("Choisissez au moins une facture.");
  checkAllocations(free, parts);
  await tx.insert(schema.paymentAllocation).values(parts.map((p) => ({ paymentId: id, invoiceId: p.invoiceId, amount: p.amount.toFixed(2) })));
  await recomputePaid(tx, parts.map((p) => p.invoiceId));
  return pay;
}

/** Suivi bancaire d'un chèque ou d'un effet ; un impayé rouvre la créance. */
export async function moveStatus(tx: Tx, id: number, to: PayStatus) {
  const [pay] = await tx.select().from(schema.customerPayment).where(eq(schema.customerPayment.id, id)).for("update");
  if (!pay) throw new Error("Paiement introuvable.");
  if (!canMove(pay.status as PayStatus, to)) throw new Error("Ce changement d'état n'est pas possible.");
  await tx.update(schema.customerPayment).set({ status: to }).where(eq(schema.customerPayment.id, id));
  const al = await tx.select({ i: schema.paymentAllocation.invoiceId }).from(schema.paymentAllocation).where(eq(schema.paymentAllocation.paymentId, id));
  await recomputePaid(tx, al.map((a) => a.i));
  return { ...pay, status: to };
}

export async function cancelPayment(tx: Tx, id: number, reason: string) {
  const [pay] = await tx.select().from(schema.customerPayment).where(eq(schema.customerPayment.id, id)).for("update");
  if (!pay) throw new Error("Paiement introuvable.");
  if (pay.status === "cancelled") throw new Error("Ce paiement est déjà annulé.");
  if (pay.status === "deposited") throw new Error("Ce paiement est remis en banque : attendez son encaissement ou son rejet.");
  await tx.update(schema.customerPayment).set({ status: "cancelled", cancelReason: reason }).where(eq(schema.customerPayment.id, id));
  const al = await tx.select({ i: schema.paymentAllocation.invoiceId }).from(schema.paymentAllocation).where(eq(schema.paymentAllocation.paymentId, id));
  await recomputePaid(tx, al.map((a) => a.i));
  return pay;
}

/** Factures à régler d'un client, avec leur reste. */
export async function openInvoices(tx: Tx, customerId: string) {
  const rows = await tx
    .select()
    .from(schema.salesInvoice)
    .where(and(eq(schema.salesInvoice.customerId, customerId), eq(schema.salesInvoice.kind, "invoice"), inArray(schema.salesInvoice.status, ["validated", "sent"])))
    .orderBy(schema.salesInvoice.dueDate, schema.salesInvoice.id);
  return rows.map((i) => ({ ...i, left: c(Number(i.totalTtc) - Number(i.paidAmount)) })).filter((i) => i.left > 0.004);
}
