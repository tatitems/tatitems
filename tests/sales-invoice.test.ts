import { beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "@/db/schema";
import { createDeposit, createFromDeliveries, createProforma, deleteDraft, invoiceableDeliveries, markInvoiceSent, saveDraft, validateInvoice } from "@/lib/sales-invoice";

let db: NodePgDatabase<typeof schema>;
const me = { id: "u1", name: "Testeur" };
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Casablanca" }).format(new Date());
let stdDelivery = 0;
let customDelivery = 0;
let customOrder = 0;

beforeAll(async () => {
  const pg = drizzle(new PGlite(), { schema });
  await migrate(pg, { migrationsFolder: "./drizzle" });
  db = pg as unknown as NodePgDatabase<typeof schema>;
  const y = Number(today.slice(0, 4));
  await db.insert(schema.user).values({ id: "u1", name: "Testeur", email: "t@t.t", emailVerified: true, createdAt: new Date(), updatedAt: new Date() });
  await db.insert(schema.fiscalYear).values({ year: y, startsOn: `${y}-01-01`, endsOn: `${y}-12-31` });
  await db.insert(schema.documentType).values([
    { code: "FAC", label: "Facture", prefix: "FAC" },
    { code: "PRO", label: "Pro forma", prefix: "PRO" },
    { code: "AV", label: "Avoir", prefix: "AV" },
  ]);
  await db.insert(schema.taxRate).values({ id: "TVA20", label: "TVA", rate: "20" });
  await db.insert(schema.unit).values({ code: "PCE", label: "Pièce" });
  await db.insert(schema.customer).values([
    { id: "c1", code: "CLI-0001", name: "Cabinet", paymentDays: 30 },
    { id: "c2", code: "CLI-0002", name: "Autre" },
  ]);
  await db.insert(schema.product).values([
    { id: "p", reference: "P", designation: "Consommable", unitCode: "PCE", taxRateId: "TVA20" },
    { id: "x", reference: "X", designation: "Implant", unitCode: "PCE", taxRateId: "TVA20", customMade: true },
  ]);
  // Commande standard livrée
  const [o1] = await db.insert(schema.salesOrder).values({ number: "BC-T-1", customerId: "c1", status: "delivered", orderDate: today, createdByName: "T" }).returning();
  const [l1] = await db.insert(schema.salesOrderLine).values({ orderId: o1.id, position: 1, productId: "p", designation: "Consommable", quantity: "4", deliveredQty: "4", unitPrice: "100", discountPct: "10", taxRate: "20", lineHt: "360" }).returning();
  const [d1] = await db.insert(schema.delivery).values({ number: "BL-T-1", orderId: o1.id, customerId: "c1", deliveryDate: today, createdByName: "T" }).returning();
  await db.insert(schema.deliveryItem).values({ deliveryId: d1.id, orderLineId: l1.id, quantity: "4" });
  stdDelivery = d1.id;
  // Commande sur mesure : 6000 HT, acompte 30 %
  const [o2] = await db.insert(schema.salesOrder).values({ number: "BC-T-2", customerId: "c1", kind: "custom", status: "confirmed", customStage: "ready", depositPct: "30", caseRef: "CAS-1", orderDate: today, createdByName: "T" }).returning();
  customOrder = o2.id;
  const [l2] = await db.insert(schema.salesOrderLine).values({ orderId: o2.id, position: 1, productId: "x", designation: "Implant", quantity: "1", deliveredQty: "1", unitPrice: "5000", taxRate: "20", lineHt: "5000" }).returning();
  const [d2] = await db.insert(schema.delivery).values({ number: "BL-T-2", orderId: o2.id, customerId: "c1", deliveryDate: today, createdByName: "T" }).returning();
  await db.insert(schema.deliveryItem).values({ deliveryId: d2.id, orderLineId: l2.id, quantity: "1" });
  customDelivery = d2.id;
});

describe("factures clients", () => {
  it("brouillon : échéance du client, totaux par taux, bon réservé à la facture", async () => {
    const r = await db.transaction((tx) => createFromDeliveries(tx, me, { customerId: "c1", deliveryIds: [stdDelivery], invoiceDate: today, notes: "" }));
    expect(r.invoice.number).toBeNull();
    expect(r.invoice.status).toBe("draft");
    expect(Number(r.invoice.totalHt)).toBe(360);
    expect(Number(r.invoice.totalTtc)).toBe(432);
    expect(r.invoice.dueDate > today).toBe(true);
    const [d] = await db.select().from(schema.delivery).where(eq(schema.delivery.id, stdDelivery));
    expect(d.invoiceId).toBe(r.invoice.id);
    await expect(db.transaction((tx) => createFromDeliveries(tx, me, { customerId: "c1", deliveryIds: [stdDelivery], invoiceDate: today, notes: "" }))).rejects.toThrow(/déjà facturé/);
    await expect(db.transaction((tx) => createFromDeliveries(tx, me, { customerId: "c2", deliveryIds: [customDelivery], invoiceDate: today, notes: "" }))).rejects.toThrow(/d'un même client|pas à ce client/);
  });

  it("suppression du brouillon : le bon redevient facturable", async () => {
    const [inv] = await db.select().from(schema.salesInvoice);
    await db.transaction((tx) => deleteDraft(tx, inv.id));
    expect((await db.select().from(schema.salesInvoice)).length).toBe(0);
    expect((await db.transaction((tx) => invoiceableDeliveries(tx, "c1"))).map((x) => x.d.number)).toContain("BL-T-1");
  });

  it("validation : numéro FAC en séquence, modification ensuite refusée", async () => {
    const a = await db.transaction((tx) => createFromDeliveries(tx, me, { customerId: "c1", deliveryIds: [stdDelivery], invoiceDate: today, notes: "" }));
    await db.transaction((tx) => saveDraft(tx, a.invoice.id, { invoiceDate: today, dueDate: today, paymentTerms: "Comptant", paymentMethod: "Virement", notes: "" }));
    const v = await db.transaction((tx) => validateInvoice(tx, me, a.invoice.id));
    expect(v.number).toMatch(/^FAC-\d{4}-00001$/);
    await expect(db.transaction((tx) => saveDraft(tx, a.invoice.id, { invoiceDate: today, dueDate: today, paymentTerms: "", paymentMethod: "", notes: "" }))).rejects.toThrow(/avoir/);
    await expect(db.transaction((tx) => deleteDraft(tx, a.invoice.id))).rejects.toThrow(/avoir/);
    await db.transaction((tx) => markInvoiceSent(tx, a.invoice.id));
    const [row] = await db.select().from(schema.salesInvoice).where(eq(schema.salesInvoice.id, a.invoice.id));
    expect(row.status).toBe("sent");
  });

  it("acompte sur mesure, puis solde avec déduction de l'acompte", async () => {
    const dep = await db.transaction((tx) => createDeposit(tx, me, { orderId: customOrder, invoiceDate: today }));
    expect(Number(dep.invoice.totalHt)).toBe(1500);
    expect(Number(dep.invoice.totalTtc)).toBe(1800);
    await expect(db.transaction((tx) => createDeposit(tx, me, { orderId: customOrder, invoiceDate: today }))).rejects.toThrow(/déjà une facture d'acompte/);
    const v = await db.transaction((tx) => validateInvoice(tx, me, dep.invoice.id));
    expect(v.number).toMatch(/-00002$/);
    const bal = await db.transaction((tx) => createFromDeliveries(tx, me, { customerId: "c1", deliveryIds: [customDelivery], invoiceDate: today, notes: "" }));
    expect(bal.invoice.purpose).toBe("balance");
    expect(Number(bal.invoice.totalHt)).toBe(3500);
    expect(Number(bal.invoice.totalTtc)).toBe(4200);
    const [d] = await db.select().from(schema.salesInvoice).where(eq(schema.salesInvoice.id, dep.invoice.id));
    expect(d.deductedById).toBe(bal.invoice.id);
    await db.transaction((tx) => deleteDraft(tx, bal.invoice.id));
    const [d2] = await db.select().from(schema.salesInvoice).where(eq(schema.salesInvoice.id, dep.invoice.id));
    expect(d2.deductedById).toBeNull();
  });

  it("la date ne remonte pas avant la dernière facture validée", async () => {
    const b = await db.transaction((tx) => createFromDeliveries(tx, me, { customerId: "c1", deliveryIds: [customDelivery], invoiceDate: `${today.slice(0, 4)}-01-01`, notes: "" }));
    await expect(db.transaction((tx) => validateInvoice(tx, me, b.invoice.id))).rejects.toThrow(/postérieure ou égale/);
    await db.transaction((tx) => deleteDraft(tx, b.invoice.id));
  });

  it("pro forma : séquence PRO à part, aucun lien avec la séquence FAC", async () => {
    const p = await db.transaction((tx) => createProforma(tx, me, { orderId: customOrder, invoiceDate: today }));
    expect(p.invoice.kind).toBe("proforma");
    const v = await db.transaction((tx) => validateInvoice(tx, me, p.invoice.id));
    expect(v.number).toMatch(/^PRO-\d{4}-00001$/);
  });
});

describe("bon facturé", () => {
  it("un bon repris par une facture ne s'annule pas", async () => {
    const { cancelDelivery } = await import("@/lib/delivery");
    await expect(db.transaction((tx) => cancelDelivery(tx, me, stdDelivery, "test"))).rejects.toThrow(/repris par une facture/);
  });
});

describe("avoirs", () => {
  it("avoir partiel puis total : reste à payer, quantités plafonnées, facture annulée", async () => {
    const { createCreditNote, creditableLines } = await import("@/lib/sales-invoice");
    const [inv] = await db.select().from(schema.salesInvoice).where(eq(schema.salesInvoice.number, "FAC-" + today.slice(0, 4) + "-00001"));
    const [line] = await creditableLines(db as never, inv.id);
    expect(line.left).toBe(4);
    const a = await db.transaction((tx) => createCreditNote(tx, me, { invoiceId: inv.id, date: today, reason: "1 retourné", lines: [{ lineId: line.id, quantity: 1 }] }));
    expect(a.creditNote.number).toMatch(/^AV-\d{4}-00001$/);
    expect(Number(a.creditNote.totalTtc)).toBe(108);
    expect(a.cancelled).toBe(false);
    const [mid] = await db.select().from(schema.salesInvoice).where(eq(schema.salesInvoice.id, inv.id));
    expect(Number(mid.paidAmount)).toBe(108);
    await expect(db.transaction((tx) => createCreditNote(tx, me, { invoiceId: inv.id, date: today, reason: "x", lines: [{ lineId: line.id, quantity: 4 }] }))).rejects.toThrow(/restent créditables/);
    const b = await db.transaction((tx) => createCreditNote(tx, me, { invoiceId: inv.id, date: today, reason: "reste", lines: [{ lineId: line.id, quantity: 3 }] }));
    expect(b.cancelled).toBe(true);
    const [end] = await db.select().from(schema.salesInvoice).where(eq(schema.salesInvoice.id, inv.id));
    expect(end.status).toBe("cancelled");
  });
});
