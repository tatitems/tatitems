import { beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { and, eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "@/db/schema";
import { cancelReceipt, receiptUnitCost, receiveOrder, type ReceiptRowInput } from "@/lib/receiving";
import { recordMovement } from "@/lib/stock-moves";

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
  await db.insert(schema.documentType).values([
    { code: "MVT", label: "Mouvement", prefix: "MVT" },
    { code: "BRF", label: "Réception", prefix: "BRF" },
  ]);
  await db.insert(schema.taxRate).values({ id: "TVA20", label: "TVA", rate: "20" });
  await db.insert(schema.unit).values({ code: "PCE", label: "Pièce" });
  await db.insert(schema.currency).values({ code: "EUR", name: "Euro" });
  await db.insert(schema.warehouse).values([
    { code: "A", name: "Dépôt A" },
    { code: "Q", name: "Quarantaine", quarantine: true },
  ]);
  await db.insert(schema.supplier).values({ id: "s1", code: "FRS-0001", tradeName: "Fab", country: "BR", currency: "EUR" });
  await db.insert(schema.product).values([
    { id: "m", reference: "MACH", designation: "Machine", unitCode: "PCE", taxRateId: "TVA20", tracking: "serial" },
    { id: "c", reference: "CONS", designation: "Consommable", unitCode: "PCE", taxRateId: "TVA20", tracking: "lot", expiryManaged: true },
  ]);
  const [po] = await db
    .insert(schema.purchaseOrder)
    .values({ number: "BCF-T-1", supplierId: "s1", status: "sent", orderDate: "2026-01-01", currency: "EUR", exchangeRate: "10", shippingCost: "100", createdByName: "T" })
    .returning();
  orderId = po.id;
  const ls = await db
    .insert(schema.purchaseOrderLine)
    .values([
      { orderId, position: 1, productId: "m", designation: "Machine", quantity: "2", unitPrice: "400", taxRate: "0", lineHt: "800" },
      { orderId, position: 2, productId: "c", designation: "Consommable", quantity: "100", unitPrice: "2", taxRate: "0", lineHt: "200" },
    ])
    .returning();
  lineIds.push(...ls.map((l) => l.id));
});

const row = (r: Partial<ReceiptRowInput>): ReceiptRowInput => ({
  orderLineId: lineIds[0],
  quantity: 0,
  conforming: true,
  issue: "",
  lot: "",
  serials: [],
  expiryDate: null,
  mfgDate: null,
  location: "",
  ...r,
});
const receive = (rows: ReceiptRowInput[]) =>
  db.transaction((tx) => receiveOrder(tx, me, { orderId, warehouse: "A", receivedDate: "2026-02-01", deliveryNote: "BL-9", comment: "", rows }));
const qty = async (productId: string, warehouse: string) =>
  (await db.select().from(schema.stockBalance).where(and(eq(schema.stockBalance.productId, productId), eq(schema.stockBalance.warehouse, warehouse)))).reduce((s, b) => s + Number(b.qty), 0);
const status = async () => (await db.select().from(schema.purchaseOrder).where(eq(schema.purchaseOrder.id, orderId)))[0].status;

describe("réception fournisseur", () => {
  it("coût d'entrée : prix net + part du transport, converti en MAD", () => {
    // 800 € de ligne sur 1 000 € : 80 € de transport ; (800 + 80) / 2 × 10 = 4 400 MAD.
    expect(receiptUnitCost({ quantity: 2, lineHt: 800 }, 1000, 100, 10)).toBe(4400);
  });

  it("refuse les réceptions incomplètes ou en trop", async () => {
    await expect(receive([row({ serials: [] })])).rejects.toThrow(/numéros de série/);
    await expect(receive([row({ orderLineId: lineIds[1], quantity: 10, lot: "L1" })])).rejects.toThrow(/expiration obligatoire/);
    await expect(receive([row({ orderLineId: lineIds[1], quantity: 101, lot: "L1", expiryDate: "2030-01-01" })])).rejects.toThrow(/restant/);
    await expect(receive([row({ orderLineId: lineIds[1], quantity: 5, lot: "L0", expiryDate: "2020-01-01" })])).rejects.toThrow(/expiré/);
    await expect(receive([row({ orderLineId: lineIds[1], quantity: 5, lot: "L1", expiryDate: "2030-01-01", conforming: false })])).rejects.toThrow(/motif/);
  });

  it("réception partielle : conformes en stock, non conformes en Quarantaine, statut partiel", async () => {
    const r = await receive([
      row({ serials: ["SN1"] }),
      row({ orderLineId: lineIds[1], quantity: 90, lot: "L1", expiryDate: "2030-01-01", location: "R1" }),
      row({ orderLineId: lineIds[1], quantity: 10, lot: "L1", expiryDate: "2030-01-01", conforming: false, issue: "Emballage percé" }),
    ]);
    expect(r.receipt.number).toMatch(/^BRF-\d{4}-00001$/);
    expect(r.status).toBe("partial");
    expect(await qty("m", "A")).toBe(1);
    expect(await qty("c", "A")).toBe(90);
    expect(await qty("c", "Q")).toBe(10);
    const [m] = await db.select().from(schema.product).where(eq(schema.product.id, "m"));
    expect(Number(m.avgCost)).toBe(4400);
    const [lot] = await db.select().from(schema.stockLot).where(eq(schema.stockLot.number, "L1"));
    expect(lot.supplierId).toBe("s1");
  });

  it("solde de la commande : statut réceptionnée ; annulation impossible si le stock est parti", async () => {
    const r = await receive([row({ serials: ["SN2"] })]);
    expect(r.status).toBe("received");
    const [sn2] = await db.select().from(schema.stockLot).where(eq(schema.stockLot.number, "SN2"));
    await db.transaction((tx) =>
      recordMovement(tx, me, { type: "internal_use", productId: "m", quantity: 1, lotId: sn2.id, fromWarehouse: "A", fromLocation: "", toWarehouse: null, toLocation: "", unitCost: null, docRef: "", reason: "démo", comment: "", allowNegative: false }, true),
    );
    await expect(db.transaction((tx) => cancelReceipt(tx, me, r.receipt.id, "erreur"))).rejects.toThrow();
    expect(await status()).toBe("received");
  });

  it("annulation d'une réception : contre-mouvements et commande rouverte", async () => {
    const [first] = await db.select().from(schema.purchaseReceipt).where(eq(schema.purchaseReceipt.number, (await db.select().from(schema.purchaseReceipt))[0].number));
    await db.transaction((tx) => cancelReceipt(tx, me, first.id, "saisie en double"));
    expect(await qty("c", "A")).toBe(0);
    expect(await qty("c", "Q")).toBe(0);
    expect(await status()).toBe("partial");
    const lines = await db.select().from(schema.purchaseOrderLine).where(eq(schema.purchaseOrderLine.orderId, orderId));
    expect(lines.map((l) => Number(l.receivedQty)).sort()).toEqual([0, 1]);
  });
});
