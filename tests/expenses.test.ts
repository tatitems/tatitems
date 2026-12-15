import { beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "@/db/schema";
import { comparePeriods, monthsBetween, payStatus, periodBounds } from "@/lib/expense-types";
import { deleteExpensePayment, generateRecurring, recordExpensePayment } from "@/lib/expenses";

let db: NodePgDatabase<typeof schema>;
const me = { id: null, name: "Testeur" };
let expenseId = 0;

beforeAll(async () => {
  const pg = drizzle(new PGlite(), { schema });
  await migrate(pg, { migrationsFolder: "./drizzle" });
  db = pg as unknown as NodePgDatabase<typeof schema>;
  await db.insert(schema.fiscalYear).values([
    { year: 2026, startsOn: "2026-01-01", endsOn: "2026-12-31" },
    { year: 2027, startsOn: "2027-01-01", endsOn: "2027-12-31" },
  ]);
  await db.insert(schema.documentType).values({ code: "DEP", label: "Charge", prefix: "DEP" });
  await db.insert(schema.paymentMethod).values([
    { code: "ESP", label: "Espèces" },
    { code: "VIR", label: "Virement" },
  ]);
  const [c] = await db.insert(schema.expenseCategory).values({ name: "Loyer" }).returning();
  await db.insert(schema.recurringExpense).values({ label: "Loyer dépôt", categoryId: c.id, amountHt: "8000", taxAmount: "0", dayOfMonth: 5, startMonth: "2025-11", createdByName: "T" });
  const [e] = await db
    .insert(schema.expense)
    .values({ number: "DEP-T-1", label: "Réparation", categoryId: c.id, expenseDate: "2026-03-01", amountHt: "6000", taxAmount: "1200", amountTtc: "7200", responsibleName: "T", createdByName: "T" })
    .returning();
  expenseId = e.id;
});

describe("charges", () => {
  it("calculs de période et de statut", () => {
    expect(monthsBetween("2026-11", "2027-02")).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]);
    expect(comparePeriods("2027-01")).toEqual({ previous: "2026-12", lastYear: "2026-01" });
    expect(comparePeriods("2026")).toEqual({ previous: "2025", lastYear: "2025" });
    expect(periodBounds("2028-02")).toEqual(["2028-02-01", "2028-02-29"]);
    expect([payStatus(100, 0), payStatus(100, 40), payStatus(100, 100)]).toEqual(["unpaid", "partial", "paid"]);
  });

  it("charges récurrentes : une par mois, jamais en double, exercices fermés ignorés", async () => {
    const r1 = await db.transaction((tx) => generateRecurring(tx, "2027-02-10"));
    expect(r1.created.map((c) => c.period)).toEqual(["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12", "2027-01", "2027-02"]);
    expect(r1.skipped).toHaveLength(2); // 2025-11 et 2025-12 : exercice 2025 non ouvert
    const r2 = await db.transaction((tx) => generateRecurring(tx, "2027-02-10"));
    expect(r2.created).toEqual([]);
    const [feb] = await db.select().from(schema.expense).where(eq(schema.expense.period, "2027-02"));
    expect(feb.expenseDate).toBe("2027-02-05");
    expect(feb.number).toMatch(/^DEP-2027-/);
  });

  it("règlements partiels, plafond espèces, suppression d'un règlement", async () => {
    const pay = (amount: number, method = "ESP") => db.transaction((tx) => recordExpensePayment(tx, me, expenseId, { paidOn: "2026-03-02", amount, method, reference: "" }, 5000));
    const a = await pay(3000);
    expect(a.cashAlert).toBe(false);
    const b = await pay(2500);
    expect(b.cashAlert).toBe(true); // 5 500 MAD en espèces
    await expect(pay(2000, "VIR")).rejects.toThrow(/reste à payer/);
    await pay(1700, "VIR");
    let [e] = await db.select().from(schema.expense).where(eq(schema.expense.id, expenseId));
    expect(e.status).toBe("paid");
    const [cash] = await db.select().from(schema.expensePayment).where(eq(schema.expensePayment.amount, "2500.00"));
    await db.transaction((tx) => deleteExpensePayment(tx, expenseId, cash.id, 5000));
    [e] = await db.select().from(schema.expense).where(eq(schema.expense.id, expenseId));
    expect(e.status).toBe("partial");
    expect(Number(e.paidAmount)).toBe(4700);
    expect(e.cashAlert).toBe(false);
  });
});
