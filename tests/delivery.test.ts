import { beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "@/db/schema";
import { cancelDelivery, createDelivery, pickCandidates, stockNeeds } from "@/lib/delivery";
import { reserveOrder } from "@/lib/stock-moves";

let db: NodePgDatabase<typeof schema>;
const me = { id: "u1", name: "Testeur" };
let orderId = 0;
let lineP = 0;
let lineK = 0;
const bal = async (productId: string, lot: number | null) => {
  const rows = await db.select().from(schema.stockBalance).where(eq(schema.stockBalance.productId, productId));
  const r = rows.find((x) => x.lotId === lot && x.warehouse === "A")!;
  return { qty: Number(r.qty), reserved: Number(r.reserved), id: r.id };
};

beforeAll(async () => {
  const pg = drizzle(new PGlite(), { schema });
  await migrate(pg, { migrationsFolder: "./drizzle" });
  db = pg as unknown as NodePgDatabase<typeof schema>;
  const y = Number(new Intl.DateTimeFormat("en", { timeZone: "Africa/Casablanca", year: "numeric" }).format(new Date()));
  await db.insert(schema.user).values({ id: "u1", name: "Testeur", email: "t@t.t", emailVerified: true, createdAt: new Date(), updatedAt: new Date() });
  await db.insert(schema.fiscalYear).values({ year: y, startsOn: `${y}-01-01`, endsOn: `${y}-12-31` });
  await db.insert(schema.documentType).values([
    { code: "MVT", label: "Mouvement", prefix: "MVT" },
    { code: "BL", label: "Bon de livraison", prefix: "BL" },
  ]);
  await db.insert(schema.taxRate).values({ id: "TVA20", label: "TVA", rate: "20" });
  await db.insert(schema.unit).values({ code: "PCE", label: "Pièce" });
  await db.insert(schema.warehouse).values([
    { code: "A", name: "Dépôt A" },
    { code: "Q", name: "Quarantaine", quarantine: true },
  ]);
  await db.insert(schema.customer).values({ id: "c1", code: "CLI-0001", name: "Cabinet" });
  await db.insert(schema.product).values([
    { id: "p", reference: "P", designation: "Consommable", unitCode: "PCE", taxRateId: "TVA20", tracking: "lot" },
    { id: "q", reference: "Q", designation: "Composant", unitCode: "PCE", taxRateId: "TVA20" },
    { id: "k", reference: "K", designation: "Kit", unitCode: "PCE", taxRateId: "TVA20", isKit: true },
  ]);
  await db.insert(schema.kitComponent).values({ kitId: "k", componentId: "q", quantity: "2" });
  const lots = await db
    .insert(schema.stockLot)
    .values([
      { productId: "p", number: "L1", kind: "lot", expiryDate: "2099-01-01" },
      { productId: "p", number: "L2", kind: "lot", expiryDate: "2098-01-01" },
      { productId: "p", number: "LX", kind: "lot", expiryDate: "2000-01-01" },
    ])
    .returning();
  await db.insert(schema.stockBalance).values([
    { productId: "p", warehouse: "A", lotId: lots[0].id, qty: "10" },
    { productId: "p", warehouse: "A", lotId: lots[1].id, qty: "5" },
    { productId: "p", warehouse: "A", lotId: lots[2].id, qty: "5" },
    { productId: "q", warehouse: "A", qty: "20" },
  ]);
  const [o] = await db.insert(schema.salesOrder).values({ number: "BC-T-1", customerId: "c1", status: "confirmed", orderDate: "2026-01-01", createdByName: "T" }).returning();
  orderId = o.id;
  const ls = await db
    .insert(schema.salesOrderLine)
    .values([
      { orderId, position: 1, productId: "p", designation: "Consommable", quantity: "8", unitPrice: "10", taxRate: "20", lineHt: "80" },
      { orderId, position: 2, productId: "k", designation: "Kit", quantity: "3", unitPrice: "10", taxRate: "20", lineHt: "30" },
    ])
    .returning();
  lineP = ls[0].id;
  lineK = ls[1].id;
  await db.transaction((tx) => reserveOrder(tx, orderId));
});

describe("livraisons", () => {
  it("besoins : kit décomposé, sur mesure sans stock", () => {
    const comps = [{ kitId: "k", componentId: "q", quantity: "2" }];
    expect(stockNeeds({ id: "k", isKit: true, customMade: false }, comps, 3)).toEqual([{ productId: "q", qty: 6 }]);
    expect(stockNeeds({ id: "x", isKit: false, customMade: true }, comps, 3)).toEqual([]);
  });

  it("les lots expirés ne sont pas proposés ; la réservation de la commande compte comme libre", async () => {
    const c = await db.transaction((tx) => pickCandidates(tx, ["p"], orderId));
    expect(c.map((x) => x.label.split(" · ")[1].split(" ")[0]).sort()).toEqual(["L1", "L2"]);
    expect(c.every((x) => x.available === x.qty)).toBe(true);
  });

  it("livraison partielle : stock sorti du lot choisi, reliquat réservé, commande partielle", async () => {
    const l1 = await bal("p", (await db.select().from(schema.stockLot)).find((l) => l.number === "L1")!.id);
    const qBal = await bal("q", null);
    const out = await db.transaction((tx) =>
      createDelivery(tx, me, {
        orderId,
        date: "2026-12-15",
        notes: "",
        items: [
          { orderLineId: lineP, quantity: 5 },
          { orderLineId: lineK, quantity: 1 },
        ],
        picks: [
          { orderLineId: lineP, productId: "p", balanceId: l1.id, quantity: 5 },
          { orderLineId: lineK, productId: "q", balanceId: qBal.id, quantity: 2 },
        ],
      }),
    );
    expect(out.status).toBe("partial");
    expect(out.delivery.number).toMatch(/^BL-\d{4}-00001$/);
    expect((await bal("p", (await db.select().from(schema.stockLot)).find((l) => l.number === "L1")!.id)).qty).toBe(5);
    expect((await bal("q", null)).qty).toBe(18);
    const lines = await db.select().from(schema.salesOrderLine).where(eq(schema.salesOrderLine.orderId, orderId));
    expect(lines.map((l) => Number(l.deliveredQty)).sort()).toEqual([1, 5]);
    // reliquat : 3 consommables + 2 kits (4 composants) restent réservés
    const reserved = (await db.select().from(schema.stockBalance)).reduce((a, b) => a + Number(b.reserved), 0);
    expect(reserved).toBe(3 + 4);
  });

  it("refuse un prélèvement incomplet, trop grand, ou sur lot expiré", async () => {
    const lots = await db.select().from(schema.stockLot);
    const expired = await bal("p", lots.find((l) => l.number === "LX")!.id);
    const l2 = await bal("p", lots.find((l) => l.number === "L2")!.id);
    const base = { orderId, date: "2026-12-15", notes: "", items: [{ orderLineId: lineP, quantity: 3 }] };
    await expect(db.transaction((tx) => createDelivery(tx, me, { ...base, picks: [{ orderLineId: lineP, productId: "p", balanceId: l2.id, quantity: 2 }] }))).rejects.toThrow(/3 à prélever, 2 choisi/);
    await expect(db.transaction((tx) => createDelivery(tx, me, { ...base, picks: [{ orderLineId: lineP, productId: "p", balanceId: expired.id, quantity: 3 }] }))).rejects.toThrow(/expiré/);
    await expect(db.transaction((tx) => createDelivery(tx, me, { ...base, items: [{ orderLineId: lineP, quantity: 4 }], picks: [{ orderLineId: lineP, productId: "p", balanceId: l2.id, quantity: 4 }] }))).rejects.toThrow(/il reste 3/);
  });

  it("annulation du bon : stock et quantités rétablis", async () => {
    const [d] = await db.select().from(schema.delivery);
    await db.transaction((tx) => cancelDelivery(tx, me, d.id, "Erreur de saisie"));
    const lots = await db.select().from(schema.stockLot);
    expect((await bal("p", lots.find((l) => l.number === "L1")!.id)).qty).toBe(10);
    expect((await bal("q", null)).qty).toBe(20);
    const [o] = await db.select().from(schema.salesOrder);
    expect(o.status).toBe("confirmed");
    const reserved = (await db.select().from(schema.stockBalance)).reduce((a, b) => a + Number(b.reserved), 0);
    expect(reserved).toBe(8 + 6);
    await expect(db.transaction((tx) => cancelDelivery(tx, me, d.id, "encore"))).rejects.toThrow(/déjà annulé/);
  });
});
