import { beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "@/db/schema";
import { allocateAdvance, cancelPayment, createPayment, DuplicatePayment, moveStatus, openInvoices } from "@/lib/customer-payment";
import { autoAllocate, canMove, checkAllocations, initialStatus } from "@/lib/payment-rules";

let db: NodePgDatabase<typeof schema>;
const me = { id: "u1", name: "Testeur" };
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Casablanca" }).format(new Date());
let inv1 = 0;
let inv2 = 0;
let cash = 0;
let bank = 0;

const paid = async (id: number) => Number((await db.select().from(schema.salesInvoice).where(eq(schema.salesInvoice.id, id)))[0].paidAmount);
const mk = (over: Partial<Parameters<typeof createPayment>[2]> = {}) => ({ customerId: "c1", accountId: bank, method: "transfer" as const, amount: 100, date: today, reference: "", notes: "", allocations: [], ...over });

beforeAll(async () => {
  const pg = drizzle(new PGlite(), { schema });
  await migrate(pg, { migrationsFolder: "./drizzle" });
  db = pg as unknown as NodePgDatabase<typeof schema>;
  const y = Number(today.slice(0, 4));
  await db.insert(schema.user).values({ id: "u1", name: "Testeur", email: "t@t.t", emailVerified: true, createdAt: new Date(), updatedAt: new Date() });
  await db.insert(schema.fiscalYear).values({ year: y, startsOn: `${y}-01-01`, endsOn: `${y}-12-31` });
  await db.insert(schema.documentType).values({ code: "REC", label: "Reçu", prefix: "REC" });
  await db.insert(schema.customer).values([
    { id: "c1", code: "CLI-1", name: "Cabinet" },
    { id: "c2", code: "CLI-2", name: "Autre" },
  ]);
  const [a, b] = await db.insert(schema.paymentAccount).values([{ name: "Caisse", kind: "cash" }, { name: "Banque", kind: "bank" }]).returning();
  cash = a.id;
  bank = b.id;
  const base = { kind: "invoice", status: "validated", customerId: "c1", invoiceDate: today, createdByName: "T" };
  const [i1] = await db.insert(schema.salesInvoice).values({ ...base, number: "FAC-T-1", dueDate: "2026-01-10", totalHt: "500", totalTax: "100", totalTtc: "600" }).returning();
  const [i2] = await db.insert(schema.salesInvoice).values({ ...base, number: "FAC-T-2", dueDate: "2026-02-10", totalHt: "1000", totalTax: "200", totalTtc: "1200" }).returning();
  inv1 = i1.id;
  inv2 = i2.id;
});

describe("règles", () => {
  it("états, répartition automatique, contrôle des parts", () => {
    expect(initialStatus("transfer")).toBe("cashed");
    expect(initialStatus("cheque")).toBe("received");
    expect(canMove("received", "deposited")).toBe(true);
    expect(canMove("received", "cashed")).toBe(false);
    expect(canMove("deposited", "bounced")).toBe(true);
    const r = autoAllocate([{ id: 2, dueDate: "2026-02-10", left: 1200 }, { id: 1, dueDate: "2026-01-10", left: 600 }], 1000);
    expect(r.allocations).toEqual([{ invoiceId: 1, amount: 600 }, { invoiceId: 2, amount: 400 }]);
    expect(r.advance).toBe(0);
    expect(autoAllocate([{ id: 1, dueDate: "2026-01-10", left: 600 }], 700).advance).toBe(100);
    expect(() => checkAllocations(100, [{ invoiceId: 1, amount: 200, left: 600, label: "F" }])).toThrow(/dépassent/);
    expect(() => checkAllocations(900, [{ invoiceId: 1, amount: 700, left: 600, label: "F" }])).toThrow(/reste à payer/);
  });
});

describe("encaissements", () => {
  it("un virement règle deux factures, le reste est une avance", async () => {
    const r = await db.transaction((tx) => createPayment(tx, me, mk({ amount: 1000, reference: "V-1", allocations: [{ invoiceId: inv1, amount: 600 }, { invoiceId: inv2, amount: 300 }] })));
    expect(r.payment.number).toMatch(/^REC-\d{4}-00001$/);
    expect(r.payment.status).toBe("cashed");
    expect(await paid(inv1)).toBe(600);
    expect(await paid(inv2)).toBe(300);
    expect(r.allocated).toBe(900);
  });

  it("doublon signalé, passe avec force", async () => {
    await expect(db.transaction((tx) => createPayment(tx, me, mk({ amount: 1000, reference: "V-1" })))).rejects.toBeInstanceOf(DuplicatePayment);
    const r = await db.transaction((tx) => createPayment(tx, me, mk({ amount: 1000, reference: "V-1", force: true })));
    await db.transaction((tx) => cancelPayment(tx, r.payment.id, "doublon réel"));
  });

  it("refus : trop payé, mauvais client, espèces sur compte bancaire", async () => {
    await expect(db.transaction((tx) => createPayment(tx, me, mk({ amount: 1000, allocations: [{ invoiceId: inv2, amount: 1000 }] })))).rejects.toThrow(/reste à payer/);
    await expect(db.transaction((tx) => createPayment(tx, me, mk({ customerId: "c2", allocations: [{ invoiceId: inv2, amount: 50 }] })))).rejects.toThrow(/pas une facture de ce client/);
    await expect(db.transaction((tx) => createPayment(tx, me, mk({ method: "cash" })))).rejects.toThrow(/caisse/);
    await expect(db.transaction((tx) => createPayment(tx, me, mk({ accountId: cash })))).rejects.toThrow(/compte bancaire/);
  });

  it("chèque : compte comme réglé dès réception, impayé rouvre la créance", async () => {
    const r = await db.transaction((tx) => createPayment(tx, me, mk({ method: "cheque", reference: "CH-9", amount: 900, allocations: [{ invoiceId: inv2, amount: 900 }] })));
    expect(r.payment.status).toBe("received");
    expect(await paid(inv2)).toBe(1200);
    expect((await db.transaction((tx) => openInvoices(tx, "c1"))).length).toBe(0);
    await db.transaction((tx) => moveStatus(tx, r.payment.id, "deposited"));
    await expect(db.transaction((tx) => cancelPayment(tx, r.payment.id, "x"))).rejects.toThrow(/remis en banque/);
    await db.transaction((tx) => moveStatus(tx, r.payment.id, "bounced"));
    expect(await paid(inv2)).toBe(300);
    const open = await db.transaction((tx) => openInvoices(tx, "c1"));
    expect(open.map((i) => [i.number, i.left])).toEqual([["FAC-T-2", 900]]);
    await expect(db.transaction((tx) => moveStatus(tx, r.payment.id, "cashed"))).rejects.toThrow(/pas possible/);
  });

  it("avance affectée plus tard", async () => {
    const r = await db.transaction((tx) => createPayment(tx, me, mk({ amount: 500, reference: "V-AV" })));
    expect(await paid(inv2)).toBe(300);
    await db.transaction((tx) => allocateAdvance(tx, r.payment.id, [{ invoiceId: inv2, amount: 500 }]));
    expect(await paid(inv2)).toBe(800);
    await expect(db.transaction((tx) => allocateAdvance(tx, r.payment.id, [{ invoiceId: inv2, amount: 1 }]))).rejects.toThrow(/déjà réparti/);
    await db.transaction((tx) => cancelPayment(tx, r.payment.id, "erreur"));
    expect(await paid(inv2)).toBe(300);
  });
});
