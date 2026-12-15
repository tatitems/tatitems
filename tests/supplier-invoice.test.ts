import { beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "@/db/schema";
import { approveInvoice, cancelInvoice, createInvoice, reconcile, type InvoiceInput } from "@/lib/supplier-invoice";

let db: NodePgDatabase<typeof schema>;
const me = { id: "u1", name: "Testeur" };
let orderId = 0;
const lineIds: number[] = [];

beforeAll(async () => {
  const pg = drizzle(new PGlite(), { schema });
  await migrate(pg, { migrationsFolder: "./drizzle" });
  db = pg as unknown as NodePgDatabase<typeof schema>;
  const y = Number(new Intl.DateTimeFormat("en", { timeZone: "Africa/Casablanca", year: "numeric" }).format(new Date()));
  await db.insert(schema.user).values({ id: "u1", name: "Testeur", email: "t@t.t", emailVerified: true, createdAt: new Date(), updatedAt: new Date() });
  await db.insert(schema.fiscalYear).values({ year: y, startsOn: `${y}-01-01`, endsOn: `${y}-12-31` });
  await db.insert(schema.documentType).values({ code: "FFR", label: "Facture fournisseur", prefix: "FFR" });
  await db.insert(schema.taxRate).values({ id: "TVA20", label: "TVA", rate: "20" });
  await db.insert(schema.unit).values({ code: "PCE", label: "Pièce" });
  await db.insert(schema.currency).values({ code: "EUR", name: "Euro" });
  await db.insert(schema.supplier).values({ id: "s1", code: "FRS-0001", tradeName: "Fab", country: "BR", currency: "EUR" });
  await db.insert(schema.product).values([
    { id: "a", reference: "A", designation: "A", unitCode: "PCE", taxRateId: "TVA20" },
    { id: "b", reference: "B", designation: "B", unitCode: "PCE", taxRateId: "TVA20" },
  ]);
  const [po] = await db
    .insert(schema.purchaseOrder)
    .values({ number: "BCF-T-1", supplierId: "s1", status: "partial", orderDate: "2026-01-01", currency: "EUR", exchangeRate: "10", shippingCost: "100", createdByName: "T" })
    .returning();
  orderId = po.id;
  const ls = await db
    .insert(schema.purchaseOrderLine)
    .values([
      { orderId, position: 1, productId: "a", designation: "A", quantity: "10", receivedQty: "10", unitPrice: "50", taxRate: "0", lineHt: "500" },
      { orderId, position: 2, productId: "b", designation: "B", quantity: "100", receivedQty: "60", unitPrice: "2", discountPct: "10", taxRate: "0", lineHt: "180" },
    ])
    .returning();
  lineIds.push(...ls.map((l) => l.id));
});

const input = (p: Partial<InvoiceInput>): InvoiceInput => ({
  orderId,
  supplierRef: "INV-1",
  invoiceDate: "2026-02-01",
  dueDate: null,
  exchangeRate: 10.5,
  shippingCost: 0,
  shippingTaxRate: 0,
  notes: "",
  file: null,
  lines: [],
  ...p,
});
const create = (p: Partial<InvoiceInput>) => db.transaction((tx) => createInvoice(tx, me, input(p)));

describe("rapprochement facture fournisseur", () => {
  it("détecte écarts de quantité, de prix, de TVA et de transport", () => {
    const base = { position: 1, ordered: 10, received: 6, invoicedBefore: 0, quantity: 6, orderNetPrice: 5, netPrice: 5, orderTaxRate: 20, taxRate: 20 };
    expect(reconcile([base], { ordered: 100, invoicedBefore: 0, invoiced: 100 })).toEqual([]);
    expect(reconcile([{ ...base, quantity: 8 }], { ordered: 0, invoicedBefore: 0, invoiced: 0 })[0]).toMatch(/8 facturé\(s\) pour 6 reçu/);
    expect(reconcile([{ ...base, invoicedBefore: 6, quantity: 5 }], { ordered: 0, invoicedBefore: 0, invoiced: 0 })[0]).toMatch(/11 facturé\(s\) pour 10 commandé/);
    expect(reconcile([{ ...base, netPrice: 5.2, taxRate: 0 }], { ordered: 0, invoicedBefore: 0, invoiced: 0 })).toHaveLength(2);
    expect(reconcile([], { ordered: 100, invoicedBefore: 60, invoiced: 50 })[0]).toMatch(/Transport/);
  });

  it("facture conforme : bon à payer, au taux du jour de la facture", async () => {
    const r = await create({
      shippingCost: 100,
      lines: [
        { orderLineId: lineIds[0], quantity: 10, unitPrice: 50, discountPct: 0, taxRate: 0 },
        { orderLineId: lineIds[1], quantity: 60, unitPrice: 2, discountPct: 10, taxRate: 0 },
      ],
    });
    expect(r.gaps).toEqual([]);
    expect(r.invoice.status).toBe("approved");
    expect(r.invoice.number).toMatch(/^FFR-\d{4}-00001$/);
    expect(Number(r.invoice.totalHt)).toBe(708);
    expect(Number(r.invoice.totalTtcMad)).toBe(7434);
  });

  it("refuse le doublon de n° fournisseur ; facture en écart à valider ; annulation", async () => {
    await expect(create({ lines: [{ orderLineId: lineIds[1], quantity: 1, unitPrice: 1.8, discountPct: 0, taxRate: 0 }] })).rejects.toThrow(/déjà saisie/);
    const r = await create({ supplierRef: "INV-2", lines: [{ orderLineId: lineIds[1], quantity: 10, unitPrice: 2, discountPct: 0, taxRate: 0 }] });
    expect(r.invoice.status).toBe("pending");
    expect(r.gaps.join(" ")).toMatch(/70 facturé\(s\) pour 60 reçu/);
    expect(r.gaps.join(" ")).toMatch(/prix net facturé 2 au lieu de 1.8/);
    await db.transaction((tx) => approveInvoice(tx, me, r.invoice.id, "hausse acceptée"));
    await expect(db.transaction((tx) => approveInvoice(tx, me, r.invoice.id, "x"))).rejects.toThrow(/en écart/);
    await db.transaction((tx) => cancelInvoice(tx, r.invoice.id, "erreur"));
    // Annulée : ses quantités ne comptent plus, le n° est libre.
    await expect(create({ supplierRef: "INV-2", lines: [] })).rejects.toThrow(/au moins une ligne/);
    const ok = await create({ supplierRef: "INV-2", lines: [{ orderLineId: lineIds[1], quantity: 0, unitPrice: 2, discountPct: 10, taxRate: 0 }], shippingCost: 0 }).catch((e: Error) => e.message);
    expect(ok).toMatch(/au moins une ligne/);
  });
});
