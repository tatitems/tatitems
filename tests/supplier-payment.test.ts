import { beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "@/db/schema";
import { cancelSupplierPayment, createSupplierPayment, DuplicateSupplierPayment, needsSecondSignature, payableInvoices, validateSupplierPayment } from "@/lib/supplier-payment";

let db: NodePgDatabase<typeof schema>;
const me = { id: "u1", name: "Auteur" };
const other = { id: "u2", name: "Autre" };
let cash = 0;
let bank = 0;
let i1 = 0;
let i2 = 0;
const base = { supplierId: "s1", method: "transfer" as const, date: "2026-12-18", reference: "", notes: "", exchangeRate: 10, threshold: 20000 };

beforeAll(async () => {
  const pg = drizzle(new PGlite(), { schema });
  await migrate(pg, { migrationsFolder: "./drizzle" });
  db = pg as unknown as NodePgDatabase<typeof schema>;
  const y = Number(new Intl.DateTimeFormat("en", { timeZone: "Africa/Casablanca", year: "numeric" }).format(new Date()));
  await db.insert(schema.user).values([
    { id: "u1", name: "Auteur", email: "a@t.t", emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
    { id: "u2", name: "Autre", email: "b@t.t", emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
  ]);
  await db.insert(schema.fiscalYear).values({ year: y, startsOn: `${y}-01-01`, endsOn: `${y}-12-31` });
  await db.insert(schema.documentType).values({ code: "PAF", label: "Paiement fournisseur", prefix: "PAF" });
  await db.insert(schema.currency).values({ code: "EUR", name: "Euro" });
  await db.insert(schema.supplier).values({ id: "s1", code: "FRS-1", tradeName: "Fab", country: "BR", currency: "EUR" });
  const [po] = await db.insert(schema.purchaseOrder).values({ number: "BCF-T-1", supplierId: "s1", status: "received", orderDate: "2026-01-01", currency: "EUR", exchangeRate: "10", createdByName: "T" }).returning();
  const [a, b] = await db.insert(schema.paymentAccount).values([{ name: "Caisse", kind: "cash" }, { name: "Banque", kind: "bank" }]).returning();
  cash = a.id;
  bank = b.id;
  const inv = { supplierId: "s1", orderId: po.id, invoiceDate: "2026-12-01", currency: "EUR", exchangeRate: "10", totalHt: "0", totalTax: "0", status: "approved", createdByName: "T" };
  const rows = await db.insert(schema.supplierInvoice).values([
    { ...inv, number: "FFR-T-1", supplierRef: "A", totalTtc: "1000", totalTtcMad: "10000" },
    { ...inv, number: "FFR-T-2", supplierRef: "B", totalTtc: "3000", totalTtcMad: "30000" },
  ]).returning();
  i1 = rows[0].id;
  i2 = rows[1].id;
});

describe("paiements fournisseurs", () => {
  it("seuil : au-delà, deuxième signature", () => {
    expect(needsSecondSignature(20000, 20000)).toBe(false);
    expect(needsSecondSignature(20000.01, 20000)).toBe(true);
  });

  it("sous le seuil : payé tout de suite, le reste à payer baisse", async () => {
    const r = await db.transaction((tx) => createSupplierPayment(tx, me, { ...base, accountId: bank, allocations: [{ invoiceId: i1, amount: 400 }], reference: "VIR-1" }));
    expect(r.payment.status).toBe("paid"); // 400 EUR × 10 = 4000 MAD
    expect(r.payment.amountMad).toBe("4000.00");
    const left = await db.transaction((tx) => payableInvoices(tx, "s1"));
    expect(left.find((i) => i.id === i1)?.left).toBe(600);
  });

  it("refuse : doublon, trop payé, caisse avec virement", async () => {
    await expect(db.transaction((tx) => createSupplierPayment(tx, me, { ...base, accountId: bank, allocations: [{ invoiceId: i1, amount: 400 }], reference: "VIR-1" }))).rejects.toBeInstanceOf(DuplicateSupplierPayment);
    await expect(db.transaction((tx) => createSupplierPayment(tx, me, { ...base, accountId: bank, allocations: [{ invoiceId: i1, amount: 700 }] }))).rejects.toThrow(/reste à payer/);
    await expect(db.transaction((tx) => createSupplierPayment(tx, me, { ...base, accountId: cash, allocations: [{ invoiceId: i1, amount: 10 }] }))).rejects.toThrow(/bancaire/);
  });

  it("au-delà du seuil : en attente, l'auteur ne valide pas, un autre oui", async () => {
    const r = await db.transaction((tx) => createSupplierPayment(tx, me, { ...base, accountId: bank, allocations: [{ invoiceId: i2, amount: 3000 }] }));
    expect(r.payment.status).toBe("pending"); // 30 000 MAD
    await expect(db.transaction((tx) => validateSupplierPayment(tx, me, r.payment.id, ""))).rejects.toThrow(/Séparation des tâches/);
    await db.transaction((tx) => validateSupplierPayment(tx, other, r.payment.id, "ok"));
    const [p] = await db.select().from(schema.supplierPayment).where((await import("drizzle-orm")).eq(schema.supplierPayment.id, r.payment.id));
    expect(p.status).toBe("paid");
    expect(p.decidedByName).toBe("Autre");
  });

  it("annulation : la facture redevient à payer", async () => {
    const r = await db.transaction((tx) => createSupplierPayment(tx, me, { ...base, accountId: bank, allocations: [{ invoiceId: i1, amount: 600 }] }));
    expect((await db.transaction((tx) => payableInvoices(tx, "s1"))).some((i) => i.id === i1)).toBe(false);
    await db.transaction((tx) => cancelSupplierPayment(tx, other, r.payment.id, "erreur"));
    expect((await db.transaction((tx) => payableInvoices(tx, "s1"))).find((i) => i.id === i1)?.left).toBe(600);
  });
});
