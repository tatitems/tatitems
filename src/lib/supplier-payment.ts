import { and, eq, inArray, ne, sql } from "drizzle-orm";
import type { Tx } from "@/db";
import * as schema from "@/db/schema";
import { nextDocumentNumber } from "@/lib/numbering";
import { moroccoYear } from "@/lib/stock-moves";
import type { PayMethod } from "@/lib/payment-rules";

type Me = { id: string; name: string };
const c = (n: number) => Math.round(n * 100) / 100;

/** Au-delà du seuil, le paiement attend la validation d'une autre personne (séparation des tâches, SFD 11). */
export const needsSecondSignature = (amountMad: number, threshold: number) => amountMad > threshold;

export class DuplicateSupplierPayment extends Error {
  constructor(public number: string) {
    super(`Doublon possible : le paiement ${number} a le même fournisseur, le même montant et la même référence.`);
  }
}

/** Factures « bon à payer » d'un fournisseur avec le reste à payer (paiements en attente de validation compris). */
export async function payableInvoices(tx: Tx, supplierId: string) {
  const rows = await tx
    .select({ i: schema.supplierInvoice, paid: sql<string>`coalesce((select sum(a.amount) from ${schema.supplierPaymentAllocation} a join ${schema.supplierPayment} p on p.id = a.payment_id where a.invoice_id = supplier_invoice.id and p.status <> 'cancelled'), 0)` })
    .from(schema.supplierInvoice)
    .where(and(eq(schema.supplierInvoice.supplierId, supplierId), eq(schema.supplierInvoice.status, "approved")))
    .orderBy(schema.supplierInvoice.dueDate, schema.supplierInvoice.id);
  return rows.map(({ i, paid }) => ({ ...i, paid: Number(paid), left: c(Number(i.totalTtc) - Number(paid)) })).filter((i) => i.left > 0.004);
}

export async function createSupplierPayment(
  tx: Tx,
  me: Me,
  input: { supplierId: string; accountId: number; method: PayMethod; date: string; reference: string; notes: string; exchangeRate: number; allocations: { invoiceId: number; amount: number }[]; threshold: number; force?: boolean },
) {
  if (!input.allocations.length) throw new Error("Choisissez au moins une facture à payer.");
  if (new Set(input.allocations.map((a) => a.invoiceId)).size !== input.allocations.length) throw new Error("Une facture apparaît deux fois.");
  const [sup] = await tx.select().from(schema.supplier).where(eq(schema.supplier.id, input.supplierId));
  if (!sup) throw new Error("Fournisseur inconnu.");
  const [acc] = await tx.select().from(schema.paymentAccount).where(eq(schema.paymentAccount.id, input.accountId));
  if (!acc || !acc.active) throw new Error("Compte inconnu ou désactivé.");
  if (input.method === "cash" && acc.kind !== "cash") throw new Error("Un paiement en espèces sort d'une caisse.");
  if (input.method !== "cash" && acc.kind === "cash") throw new Error("Ce moyen de paiement sort d'un compte bancaire, pas de la caisse.");
  const invs = await tx.select().from(schema.supplierInvoice).where(inArray(schema.supplierInvoice.id, input.allocations.map((a) => a.invoiceId))).for("update");
  if (invs.length !== input.allocations.length) throw new Error("Facture introuvable.");
  const currency = invs[0].currency;
  const left = new Map((await payableInvoices(tx, input.supplierId)).map((i) => [i.id, i.left]));
  for (const i of invs) {
    if (i.supplierId !== input.supplierId) throw new Error(`${i.number} n'est pas une facture de ce fournisseur.`);
    if (i.currency !== currency) throw new Error("Un paiement ne règle que des factures dans la même devise.");
    if (i.status !== "approved") throw new Error(`${i.number} n'est pas « bon à payer ».`);
  }
  let amount = 0;
  for (const a of input.allocations) {
    const inv = invs.find((i) => i.id === a.invoiceId)!;
    if (!(a.amount > 0)) throw new Error(`Montant invalide pour ${inv.number}.`);
    if (a.amount > (left.get(inv.id) ?? 0) + 0.004) throw new Error(`${inv.number} : le reste à payer est de ${(left.get(inv.id) ?? 0).toFixed(2)} ${currency}.`);
    amount = c(amount + a.amount);
  }
  const rate = currency === "MAD" ? 1 : input.exchangeRate;
  if (!(rate > 0)) throw new Error("Indiquez le taux de change du jour.");
  const ref = input.reference.trim();
  if (ref && !input.force) {
    const [dup] = await tx
      .select({ n: schema.supplierPayment.number })
      .from(schema.supplierPayment)
      .where(and(eq(schema.supplierPayment.supplierId, input.supplierId), eq(schema.supplierPayment.amount, amount.toFixed(2)), eq(schema.supplierPayment.reference, ref), ne(schema.supplierPayment.status, "cancelled")));
    if (dup) throw new DuplicateSupplierPayment(dup.n);
  }
  const amountMad = c(amount * rate);
  const status = needsSecondSignature(amountMad, input.threshold) ? "pending" : "paid";
  const number = await nextDocumentNumber(tx, "PAF", moroccoYear());
  const [pay] = await tx
    .insert(schema.supplierPayment)
    .values({ number, supplierId: input.supplierId, accountId: input.accountId, method: input.method, currency, exchangeRate: String(rate), amount: amount.toFixed(2), amountMad: amountMad.toFixed(2), paymentDate: input.date, reference: ref, notes: input.notes, status, createdBy: me.id, createdByName: me.name })
    .returning();
  await tx.insert(schema.supplierPaymentAllocation).values(input.allocations.map((a) => ({ paymentId: pay.id, invoiceId: a.invoiceId, amount: a.amount.toFixed(2) })));
  return { payment: pay, supplier: sup, account: acc };
}

/** Validation par une autre personne que l'auteur : le paiement part. */
export async function validateSupplierPayment(tx: Tx, me: Me, id: number, note: string) {
  const [pay] = await tx.select().from(schema.supplierPayment).where(eq(schema.supplierPayment.id, id)).for("update");
  if (!pay) throw new Error("Paiement introuvable.");
  if (pay.status !== "pending") throw new Error("Ce paiement n'attend pas de validation.");
  if (pay.createdBy === me.id) throw new Error("Séparation des tâches : celui qui a créé ce paiement ne peut pas le valider.");
  await tx.update(schema.supplierPayment).set({ status: "paid", decidedBy: me.id, decidedByName: me.name, decidedAt: new Date(), decisionNote: note }).where(eq(schema.supplierPayment.id, id));
  return pay;
}

/** Refus d'un paiement en attente, ou annulation d'un paiement déjà passé (erreur de saisie) : les factures redeviennent à payer. */
export async function cancelSupplierPayment(tx: Tx, me: Me, id: number, reason: string) {
  const [pay] = await tx.select().from(schema.supplierPayment).where(eq(schema.supplierPayment.id, id)).for("update");
  if (!pay) throw new Error("Paiement introuvable.");
  if (pay.status === "cancelled") throw new Error("Ce paiement est déjà annulé.");
  await tx.update(schema.supplierPayment).set({ status: "cancelled", decidedBy: me.id, decidedByName: me.name, decidedAt: new Date(), decisionNote: reason }).where(eq(schema.supplierPayment.id, id));
  return pay;
}
