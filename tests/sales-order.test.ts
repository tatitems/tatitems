import { beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "@/db/schema";
import { deliverable, depositAmount, needsDirection, nextStage, planReservation } from "@/lib/sales-order";
import { releaseOrder, reserveOrder } from "@/lib/stock-moves";

describe("commandes clients : règles", () => {
  it("répartition FEFO : péremption proche d'abord, puis le plus ancien", () => {
    const r = planReservation(
      [
        { id: 1, free: 5, expiry: null },
        { id: 2, free: 4, expiry: "2027-03-01" },
        { id: 3, free: 6, expiry: "2027-01-01" },
        { id: 4, free: 0, expiry: "2026-12-20" },
      ],
      8,
    );
    expect(r.allocations).toEqual([
      { balanceId: 3, qty: 6 },
      { balanceId: 2, qty: 2 },
    ]);
    expect(r.missing).toBe(0);
    expect(planReservation([{ id: 1, free: 3, expiry: null }], 5).missing).toBe(2);
  });

  it("direction : remise au-delà du maximum ou plafond de crédit dépassé", () => {
    const base = { maxDiscount: 5, discountLimit: 10, creditLimit: 30000, exposure: 10000, ttc: 15000 };
    expect(needsDirection(base)).toEqual([]);
    expect(needsDirection({ ...base, maxDiscount: 12 })).toHaveLength(1);
    expect(needsDirection({ ...base, ttc: 20000.01 })).toHaveLength(1);
    expect(needsDirection({ ...base, creditLimit: null, ttc: 1e9 })).toEqual([]);
    expect(needsDirection({ ...base, maxDiscount: 12, ttc: 99999 })).toHaveLength(2);
  });

  it("sur mesure : acompte, fabrication, solde, livraison dans l'ordre", () => {
    expect(() => nextStage("deposit_pending", "start")).toThrow(/après encaissement de l'acompte/);
    expect(nextStage("deposit_pending", "deposit")).toBe("deposit_paid");
    expect(nextStage("deposit_paid", "start")).toBe("in_production");
    expect(() => nextStage("in_production", "balance")).toThrow(/fabrication terminée/);
    expect(nextStage("in_production", "finish")).toBe("balance_pending");
    expect(nextStage("balance_pending", "balance")).toBe("ready");
    expect(deliverable("custom", "balance_pending")).toBe(false);
    expect(deliverable("custom", "ready")).toBe(true);
    expect(deliverable("standard", "none")).toBe(true);
    expect(depositAmount(10000, 30)).toBe(3000);
  });
});

describe("réservation de stock", () => {
  let db: NodePgDatabase<typeof schema>;
  let orderId = 0;
  const balance = async (id: number) => Number((await db.select().from(schema.stockBalance).where(eq(schema.stockBalance.id, id)))[0].reserved);

  beforeAll(async () => {
    const pg = drizzle(new PGlite(), { schema });
    await migrate(pg, { migrationsFolder: "./drizzle" });
    db = pg as unknown as NodePgDatabase<typeof schema>;
    await db.insert(schema.taxRate).values({ id: "TVA20", label: "TVA", rate: "20" });
    await db.insert(schema.unit).values({ code: "PCE", label: "Pièce" });
    await db.insert(schema.warehouse).values([
      { code: "A", name: "Dépôt A" },
      { code: "Q", name: "Quarantaine", quarantine: true },
    ]);
    await db.insert(schema.customer).values({ id: "c1", code: "CLI-0001", name: "Cabinet" });
    await db.insert(schema.product).values([
      { id: "p", reference: "P", designation: "Produit", unitCode: "PCE", taxRateId: "TVA20" },
      { id: "k", reference: "K", designation: "Kit", unitCode: "PCE", taxRateId: "TVA20", isKit: true },
      { id: "x", reference: "X", designation: "Sur mesure", unitCode: "PCE", taxRateId: "TVA20", customMade: true },
    ]);
    await db.insert(schema.kitComponent).values({ kitId: "k", componentId: "p", quantity: "2" });
    await db.insert(schema.stockBalance).values([
      { productId: "p", warehouse: "A", qty: "10" },
      { productId: "p", warehouse: "Q", qty: "50" },
    ]);
    const [o] = await db.insert(schema.salesOrder).values({ number: "BC-T-1", customerId: "c1", orderDate: "2026-01-01", createdByName: "T" }).returning();
    orderId = o.id;
    await db.insert(schema.salesOrderLine).values([
      { orderId, position: 1, productId: "p", designation: "Produit", quantity: "3", unitPrice: "10", taxRate: "20", lineHt: "30" },
      { orderId, position: 2, productId: "k", designation: "Kit", quantity: "2", unitPrice: "10", taxRate: "20", lineHt: "20" },
      { orderId, position: 3, productId: "x", designation: "Sur mesure", quantity: "1", unitPrice: "10", taxRate: "20", lineHt: "10" },
    ]);
  });

  it("réserve le produit et les composants du kit, jamais la Quarantaine, ni le sur mesure", async () => {
    await db.transaction((tx) => reserveOrder(tx, orderId));
    const [a] = await db.select().from(schema.stockBalance).where(eq(schema.stockBalance.warehouse, "A"));
    expect(Number(a.reserved)).toBe(7); // 3 + 2 kits × 2 composants
    const [q] = await db.select().from(schema.stockBalance).where(eq(schema.stockBalance.warehouse, "Q"));
    expect(Number(q.reserved)).toBe(0);
    expect((await db.select().from(schema.stockReservation)).length).toBe(2);
  });

  it("une deuxième commande ne reçoit que ce qui reste", async () => {
    const [o2] = await db.insert(schema.salesOrder).values({ number: "BC-T-2", customerId: "c1", orderDate: "2026-01-01", createdByName: "T" }).returning();
    await db.insert(schema.salesOrderLine).values({ orderId: o2.id, position: 1, productId: "p", designation: "Produit", quantity: "4", unitPrice: "10", taxRate: "20", lineHt: "40" });
    await expect(db.transaction((tx) => reserveOrder(tx, o2.id))).rejects.toThrow(/insuffisant.*P : il manque 1/);
    const [a] = await db.select().from(schema.stockBalance).where(eq(schema.stockBalance.warehouse, "A"));
    expect(await balance(a.id)).toBe(7); // rien n'a été gardé de la tentative refusée
  });

  it("l'annulation libère les réservations", async () => {
    await db.transaction((tx) => releaseOrder(tx, orderId));
    const [a] = await db.select().from(schema.stockBalance).where(eq(schema.stockBalance.warehouse, "A"));
    expect(await balance(a.id)).toBe(0);
    expect((await db.select().from(schema.stockReservation)).length).toBe(0);
  });
});
