import { and, eq, sql } from "drizzle-orm";
import type { Tx } from "@/db";
import * as schema from "@/db/schema";
import { monthsBetween, payStatus } from "@/lib/expense-types";
import { todayMorocco } from "@/lib/lots";
import { nextDocumentNumber } from "@/lib/numbering";
import { StockError } from "@/lib/stock-moves";

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
type Me = { id: string | null; name: string };

/**
 * Génère les charges récurrentes dues jusqu'au mois en cours (une par mois couvert, jamais en double :
 * contrainte unique charge récurrente + mois). Appelée à l'ouverture de l'écran des charges.
 */
export async function generateRecurring(tx: Tx, today = todayMorocco()) {
  const month = today.slice(0, 7);
  // Verrou : deux ouvertures simultanées de l'écran ne génèrent pas deux fois (ni ne consomment deux numéros).
  const recs = await tx.select().from(schema.recurringExpense).where(eq(schema.recurringExpense.active, true)).for("update");
  const skipped: string[] = [];
  const created: { number: string; label: string; period: string }[] = [];
  for (const r of recs) {
    if (r.startMonth > month) continue;
    const end = r.endMonth && r.endMonth < month ? r.endMonth : month;
    const done = new Set(
      (await tx.select({ period: schema.expense.period }).from(schema.expense).where(eq(schema.expense.recurringId, r.id))).map((x) => x.period),
    );
    for (const p of monthsBetween(r.startMonth, end)) {
      if (done.has(p)) continue;
      const [fy] = await tx.select().from(schema.fiscalYear).where(eq(schema.fiscalYear.year, Number(p.slice(0, 4))));
      if (!fy || fy.closed) {
        skipped.push(`${r.label} (${p}) : exercice ${p.slice(0, 4)} non ouvert`);
        continue;
      }
      const day = `${p}-${String(r.dayOfMonth).padStart(2, "0")}`;
      const number = await nextDocumentNumber(tx, "DEP", Number(p.slice(0, 4)));
      const [e] = await tx
        .insert(schema.expense)
        .values({
          number,
          label: `${r.label} (${p})`,
          categoryId: r.categoryId,
          payee: r.payee,
          supplierId: r.supplierId,
          expenseDate: day,
          dueDate: day,
          amountHt: r.amountHt,
          taxAmount: r.taxAmount,
          amountTtc: String(r2(Number(r.amountHt) + Number(r.taxAmount))),
          paymentMethod: r.paymentMethod,
          responsibleName: r.createdByName,
          comment: r.comment,
          recurringId: r.id,
          period: p,
          createdByName: "Charge récurrente",
        })
        .onConflictDoNothing()
        .returning();
      if (e) created.push({ number: e.number, label: e.label, period: p });
    }
  }
  return { created, skipped };
}

export type PaymentInput = { paidOn: string; amount: number; method: string; reference: string };

/** Règlement total ou partiel. Renvoie l'alerte espèces si le total payé en espèces dépasse le plafond. */
export async function recordExpensePayment(tx: Tx, me: Me, expenseId: number, p: PaymentInput, cashLimit: number) {
  const [e] = await tx.select().from(schema.expense).where(eq(schema.expense.id, expenseId)).for("update");
  if (!e) throw new StockError("Charge introuvable.");
  if (e.status === "cancelled") throw new StockError("Charge annulée.");
  if (e.status === "paid") throw new StockError("Charge déjà payée.");
  if (p.paidOn > todayMorocco()) throw new StockError("La date de paiement ne peut pas être dans le futur.");
  const rest = r2(Number(e.amountTtc) - Number(e.paidAmount));
  if (!(p.amount > 0)) throw new StockError("Montant positif attendu.");
  if (r2(p.amount) > rest) throw new StockError(`Le règlement dépasse le reste à payer (${rest.toFixed(2)} MAD).`);
  const [m] = await tx.select().from(schema.paymentMethod).where(eq(schema.paymentMethod.code, p.method));
  if (!m || !m.active) throw new StockError("Moyen de paiement inconnu.");
  await tx.insert(schema.expensePayment).values({ expenseId, paidOn: p.paidOn, amount: String(r2(p.amount)), method: p.method, reference: p.reference, createdByName: me.name });
  const paid = r2(Number(e.paidAmount) + p.amount);
  const cash = await cashPaid(tx, expenseId);
  const cashAlert = cash > cashLimit;
  await tx
    .update(schema.expense)
    .set({ paidAmount: String(paid), status: payStatus(Number(e.amountTtc), paid), cashAlert, updatedAt: new Date() })
    .where(eq(schema.expense.id, expenseId));
  return { expense: e, paid, cashAlert, cash };
}

async function cashPaid(tx: Tx, expenseId: number) {
  const [c] = await tx
    .select({ s: sql<string>`coalesce(sum(${schema.expensePayment.amount}), 0)` })
    .from(schema.expensePayment)
    .where(and(eq(schema.expensePayment.expenseId, expenseId), eq(schema.expensePayment.method, "ESP")));
  return Number(c.s);
}

/** Suppression d'un règlement saisi par erreur. */
export async function deleteExpensePayment(tx: Tx, expenseId: number, paymentId: number, cashLimit: number) {
  const [e] = await tx.select().from(schema.expense).where(eq(schema.expense.id, expenseId)).for("update");
  if (!e) throw new StockError("Charge introuvable.");
  if (e.status === "cancelled") throw new StockError("Charge annulée.");
  const [p] = await tx
    .delete(schema.expensePayment)
    .where(and(eq(schema.expensePayment.id, paymentId), eq(schema.expensePayment.expenseId, expenseId)))
    .returning();
  if (!p) throw new StockError("Règlement introuvable.");
  const paid = Math.max(0, r2(Number(e.paidAmount) - Number(p.amount)));
  await tx
    .update(schema.expense)
    .set({ paidAmount: String(paid), status: payStatus(Number(e.amountTtc), paid), cashAlert: (await cashPaid(tx, expenseId)) > cashLimit, updatedAt: new Date() })
    .where(eq(schema.expense.id, expenseId));
  return { expense: e, payment: p };
}

/** Numéro de charge dans l'exercice de la date de dépense. */
export const nextExpenseNumber = (tx: Tx, expenseDate: string) => nextDocumentNumber(tx, "DEP", Number(expenseDate.slice(0, 4)));
