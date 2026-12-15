import { beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { and, eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "@/db/schema";
import { closeInventory, lotForEntry, receiveTransfer, recordMovement, reverseMovement, startInventory, type MovementInput } from "@/lib/stock-moves";
import { kitAvailable } from "@/lib/stock-types";

let db: NodePgDatabase<typeof schema>;
const me = { id: "u1", name: "Testeur" };

beforeAll(async () => {
  const pg = drizzle(new PGlite(), { schema });
  await migrate(pg, { migrationsFolder: "./drizzle" });
  db = pg as unknown as NodePgDatabase<typeof schema>;
  const y = Number(new Intl.DateTimeFormat("en", { timeZone: "Africa/Casablanca", year: "numeric" }).format(new Date()));
  await db.insert(schema.user).values({ id: "u1", name: "Testeur", email: "t@t.t", emailVerified: true, createdAt: new Date(), updatedAt: new Date() });
  await db.insert(schema.fiscalYear).values({ year: y, startsOn: `${y}-01-01`, endsOn: `${y}-12-31` });
  await db.insert(schema.documentType).values({ code: "MVT", label: "Mouvement", prefix: "MVT" });
  await db.insert(schema.taxRate).values({ id: "TVA20", label: "TVA", rate: "20" });
  await db.insert(schema.unit).values({ code: "PCE", label: "Pièce" });
  await db.insert(schema.warehouse).values([
    { code: "A", name: "Dépôt A" },
    { code: "B", name: "Dépôt B" },
  ]);
  await db.insert(schema.product).values([
    { id: "p1", reference: "P1", designation: "Simple", unitCode: "PCE", taxRateId: "TVA20" },
    { id: "p2", reference: "P2", designation: "Série", unitCode: "PCE", taxRateId: "TVA20", tracking: "serial" },
  ]);
});

const base = (m: Partial<MovementInput>): MovementInput => ({
  type: "initial",
  productId: "p1",
  quantity: 1,
  lotId: null,
  fromWarehouse: null,
  fromLocation: "",
  toWarehouse: null,
  toLocation: "",
  unitCost: null,
  docRef: "",
  reason: "",
  comment: "",
  allowNegative: false,
  ...m,
});

const qty = async (productId: string, warehouse: string) => {
  const rows = await db
    .select()
    .from(schema.stockBalance)
    .where(and(eq(schema.stockBalance.productId, productId), eq(schema.stockBalance.warehouse, warehouse)));
  return rows.reduce((s, r) => s + Number(r.qty), 0);
};
const avg = async (id: string) => (await db.select().from(schema.product).where(eq(schema.product.id, id)))[0].avgCost;

describe("moteur de stock", () => {
  it("entrées : quantités et coût moyen pondéré", async () => {
    await db.transaction((tx) => recordMovement(tx, me, base({ quantity: 10, toWarehouse: "A", unitCost: 100 }), false));
    await db.transaction((tx) => recordMovement(tx, me, base({ quantity: 30, toWarehouse: "A", unitCost: 140 }), false));
    expect(await qty("p1", "A")).toBe(40);
    expect(Number(await avg("p1"))).toBe(130);
  });

  it("refuse un stock négatif, sauf autorisation", async () => {
    await expect(
      db.transaction((tx) => recordMovement(tx, me, base({ type: "internal_use", quantity: 50, fromWarehouse: "A", reason: "test" }), false)),
    ).rejects.toThrow(/Stock insuffisant/);
    expect(await qty("p1", "A")).toBe(40); // rien n'a bougé
    await db.transaction((tx) =>
      recordMovement(tx, me, base({ type: "internal_use", quantity: 41, fromWarehouse: "A", reason: "test", allowNegative: true }), false),
    );
    expect(await qty("p1", "A")).toBe(-1);
    await db.transaction((tx) => recordMovement(tx, me, base({ quantity: 1, toWarehouse: "A", unitCost: 130 }), false));
  });

  it("régularisation : en attente sans droit de valider, sans effet sur le stock", async () => {
    const mv = await db.transaction((tx) =>
      recordMovement(tx, me, base({ type: "adjust_out", quantity: 1, fromWarehouse: "A", reason: "casse" }), false),
    );
    expect(mv.status).toBe("pending");
    expect(await qty("p1", "A")).toBe(0);
  });

  it("transfert entre dépôts : en transit puis reçu", async () => {
    await db.transaction((tx) => recordMovement(tx, me, base({ quantity: 5, toWarehouse: "A", unitCost: 100 }), false));
    const t = await db.transaction((tx) => recordMovement(tx, me, base({ type: "transfer_wh", quantity: 2, fromWarehouse: "A", toWarehouse: "B" }), false));
    expect(t.status).toBe("in_transit");
    expect(await qty("p1", "A")).toBe(3);
    expect(await qty("p1", "B")).toBe(0);
    const r = await db.transaction((tx) => receiveTransfer(tx, t));
    expect(r.status).toBe("validated");
    expect(await qty("p1", "B")).toBe(2);
  });

  it("contre-mouvement : annule une entrée et son coût", async () => {
    const before = Number(await avg("p1"));
    const e = await db.transaction((tx) => recordMovement(tx, me, base({ quantity: 5, toWarehouse: "A", unitCost: 200 }), false));
    expect(Number(await avg("p1"))).toBeGreaterThan(before);
    const r = await db.transaction((tx) => reverseMovement(tx, e, me, "erreur de saisie", false));
    expect(r.type).toBe("reversal");
    expect(await qty("p1", "A")).toBe(3);
    expect(Number(await avg("p1"))).toBeCloseTo(before, 3);
    await expect(
      db.transaction(async (tx) => reverseMovement(tx, (await tx.select().from(schema.stockMovement).where(eq(schema.stockMovement.id, e.id)))[0], me, "x", false)),
    ).rejects.toThrow(/déjà été annulé/);
  });

  it("numéro de série : une seule unité en stock", async () => {
    const p2 = { id: "p2", tracking: "serial", expiryManaged: false };
    await db.transaction(async (tx) => {
      const lotId = await lotForEntry(tx, p2, "SN-001", { expiryDate: null, mfgDate: null });
      return recordMovement(tx, me, base({ productId: "p2", lotId, toWarehouse: "A" }), false);
    });
    await expect(
      db.transaction(async (tx) => {
        const lotId = await lotForEntry(tx, p2, "SN-001", { expiryDate: null, mfgDate: null });
        return recordMovement(tx, me, base({ productId: "p2", lotId, toWarehouse: "B" }), false);
      }),
    ).rejects.toThrow(/déjà en stock/);
  });

  it("numéros de mouvement sans trou", async () => {
    const nums = (await db.select({ n: schema.stockMovement.number }).from(schema.stockMovement)).map((r) => Number(r.n.split("-")[2])).sort((a, b) => a - b);
    expect(nums).toEqual(nums.map((_, i) => i + 1));
  });
});

describe("inventaire", () => {
  it("bloque les mouvements du dépôt pendant le comptage, puis passe les écarts", async () => {
    await db.insert(schema.documentType).values({ code: "INV", label: "Inventaire", prefix: "INV" });
    const before = await qty("p1", "B");
    const inv = await db.transaction((tx) => startInventory(tx, me, "B", ""));
    expect(inv.number).toMatch(/^INV-\d{4}-00001$/);
    await expect(db.transaction((tx) => startInventory(tx, me, "B", ""))).rejects.toThrow(/déjà en cours/);
    await expect(
      db.transaction((tx) => recordMovement(tx, me, base({ quantity: 1, toWarehouse: "B", unitCost: 100 }), false)),
    ).rejects.toThrow(/Inventaire .* en cours/);
    // Les autres dépôts restent libres.
    await db.transaction((tx) => recordMovement(tx, me, base({ quantity: 1, toWarehouse: "A", unitCost: 100 }), false));

    const lines = await db.select().from(schema.inventoryLine).where(eq(schema.inventoryLine.inventoryId, inv.id));
    expect(lines.map((l) => Number(l.expected)).reduce((a, b) => a + b, 0)).toBe(before);
    await expect(db.transaction((tx) => closeInventory(tx, inv.id, me))).rejects.toThrow(/pas encore comptée/);
    for (const l of lines) await db.update(schema.inventoryLine).set({ counted: String(Number(l.expected) - 1) }).where(eq(schema.inventoryLine.id, l.id));
    const moves = await db.transaction((tx) => closeInventory(tx, inv.id, me));
    expect(moves.every((m) => m.type === "inventory_out" && m.status === "validated")).toBe(true);
    expect(await qty("p1", "B")).toBe(before - lines.length);
    // Inventaire clos : le dépôt est de nouveau libre.
    await db.transaction((tx) => recordMovement(tx, me, base({ quantity: 1, toWarehouse: "B", unitCost: 100 }), false));
  });
});

describe("kits (Q9)", () => {
  it("disponible = nombre de kits complets", () => {
    expect(kitAvailable([{ perKit: 2, available: 7 }, { perKit: 1, available: 10 }])).toBe(3);
    expect(kitAvailable([{ perKit: 1, available: -2 }])).toBe(0);
    expect(kitAvailable([])).toBe(0);
  });
});
