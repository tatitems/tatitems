import { beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "@/db/schema";
import { allocate, allocationPreview, closeImportFile, reopenImportFile } from "@/lib/landed-cost";
import { receiveOrder } from "@/lib/receiving";
import { recordMovement } from "@/lib/stock-moves";

let db: NodePgDatabase<typeof schema>;
const me = { id: "u1", name: "Testeur" };
let orderId = 0;
let fileId = 0;
const lineIds: number[] = [];
const product = async (id: string) => (await db.select().from(schema.product).where(eq(schema.product.id, id)))[0];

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
  await db.insert(schema.warehouse).values({ code: "A", name: "Dépôt A" });
  await db.insert(schema.supplier).values({ id: "s1", code: "FRS-0001", tradeName: "Fab", country: "BR", currency: "EUR" });
  await db.insert(schema.product).values([
    { id: "a", reference: "A", designation: "A", unitCode: "PCE", taxRateId: "TVA20" },
    { id: "b", reference: "B", designation: "B", unitCode: "PCE", taxRateId: "TVA20" },
  ]);
  const [po] = await db
    .insert(schema.purchaseOrder)
    .values({ number: "BCF-T-1", supplierId: "s1", status: "sent", orderDate: "2026-01-01", currency: "EUR", exchangeRate: "10", createdByName: "T" })
    .returning();
  orderId = po.id;
  const ls = await db
    .insert(schema.purchaseOrderLine)
    .values([
      { orderId, position: 1, productId: "a", designation: "A", quantity: "10", unitPrice: "30", taxRate: "0", lineHt: "300" },
      { orderId, position: 2, productId: "b", designation: "B", quantity: "10", unitPrice: "10", taxRate: "0", lineHt: "100" },
    ])
    .returning();
  lineIds.push(...ls.map((l) => l.id));
  const [f] = await db.insert(schema.importFile).values({ number: "DIM-T-1", label: "Test", createdByName: "T" }).returning();
  fileId = f.id;
  await db.insert(schema.importFileOrder).values({ orderId, fileId });
});

describe("frais d'approche", () => {
  it("répartit au centime près, par valeur ou par quantité", () => {
    const lines = [
      { key: 1, quantity: 1, value: 1 },
      { key: 2, quantity: 1, value: 1 },
      { key: 3, quantity: 1, value: 1 },
    ];
    const v = allocate(lines, 100, "value");
    expect([...v.values()].reduce((s, x) => s + x, 0)).toBeCloseTo(100, 10);
    const q = allocate(
      [
        { key: 1, quantity: 3, value: 900 },
        { key: 2, quantity: 1, value: 100 },
      ],
      400,
      "quantity",
    );
    expect(q.get(1)).toBe(300);
    expect(q.get(2)).toBe(100);
  });

  it("refuse la clôture tant que la commande n'est pas reçue ou sans frais", async () => {
    const pv = await db.transaction((tx) => allocationPreview(tx, fileId));
    expect(pv.problems.join(" ")).toMatch(/pas entièrement réceptionnée/);
    expect(pv.problems.join(" ")).toMatch(/facture de frais/);
    await expect(db.transaction((tx) => closeImportFile(tx, me, fileId))).rejects.toThrow();
  });

  it("clôture : coût de revient, prix d'achat et coût moyen du stock restant", async () => {
    await db.transaction((tx) =>
      receiveOrder(tx, me, {
        orderId,
        warehouse: "A",
        receivedDate: "2026-02-01",
        deliveryNote: "",
        comment: "",
        rows: lineIds.map((id) => ({ orderLineId: id, quantity: 10, conforming: true, issue: "", lot: "", serials: [], expiryDate: null, mfgDate: null, location: "" })),
      }),
    );
    expect(Number((await product("a")).avgCost)).toBe(300);
    expect(Number((await product("a")).purchasePrice)).toBe(300);
    // La moitié des B est déjà sortie quand les frais arrivent.
    await db.transaction((tx) =>
      recordMovement(tx, me, { type: "internal_use", productId: "b", quantity: 5, lotId: null, fromWarehouse: "A", fromLocation: "", toWarehouse: null, toLocation: "", unitCost: null, docRef: "", reason: "démo", comment: "", allowNegative: false }, true),
    );
    await db.insert(schema.importCost).values([
      { fileId, category: "customs_duty", costDate: "2026-02-02", amountMad: "600", createdByName: "T" },
      { fileId, category: "transit", costDate: "2026-02-02", amountMad: "200", taxMad: "40", createdByName: "T" },
    ]);
    const pv = await db.transaction((tx) => allocationPreview(tx, fileId));
    expect(pv.problems).toEqual([]);
    expect(pv.total).toBe(800);
    // Valeur reçue : A 3 000, B 1 000 → A 600, B 200.
    expect(pv.rows.map((r) => r.share)).toEqual([600, 200]);
    expect(pv.rows[0].landedUnitCost).toBe(360);

    await db.transaction((tx) => closeImportFile(tx, me, fileId));
    const a = await product("a");
    const b = await product("b");
    expect(Number(a.avgCost)).toBe(360);
    expect(Number(a.purchasePrice)).toBe(360);
    // B : 5 restants sur 10 ; seule la moitié des 200 MAD va au stock : (5 × 100 + 100) / 5 = 120.
    expect(Number(b.avgCost)).toBe(120);
    expect(Number(b.purchasePrice)).toBe(120);
    await expect(db.transaction((tx) => closeImportFile(tx, me, fileId))).rejects.toThrow(/déjà clôturé/);
  });

  it("réouverture : coût moyen et prix d'achat d'avant", async () => {
    await db.transaction((tx) => reopenImportFile(tx, fileId));
    expect(Number((await product("a")).avgCost)).toBe(300);
    expect(Number((await product("b")).avgCost)).toBe(100);
    expect(Number((await product("a")).purchasePrice)).toBe(300);
    const [f] = await db.select().from(schema.importFile).where(eq(schema.importFile.id, fileId));
    expect(f.status).toBe("open");
  });
});
