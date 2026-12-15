import { beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "@/db/schema";
import { cancelReturn, createReturn, decideReturn } from "@/lib/customer-return";
import { cancelDelivery } from "@/lib/delivery";

let db: NodePgDatabase<typeof schema>;
const me = { id: "u1", name: "Testeur" };
let deliveryId = 0;
let pickId = 0;
let lotId = 0;
const qty = async (warehouse: string) => {
  const rows = await db.select().from(schema.stockBalance).where(eq(schema.stockBalance.warehouse, warehouse));
  return rows.reduce((a, r) => a + Number(r.qty), 0);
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
    { code: "RET", label: "Retour", prefix: "RET" },
  ]);
  await db.insert(schema.taxRate).values({ id: "TVA20", label: "TVA", rate: "20" });
  await db.insert(schema.unit).values({ code: "PCE", label: "Pièce" });
  await db.insert(schema.warehouse).values([
    { code: "A", name: "Dépôt A" },
    { code: "Q", name: "Quarantaine", quarantine: true },
  ]);
  await db.insert(schema.customer).values({ id: "c1", code: "CLI-0001", name: "Cabinet" });
  await db.insert(schema.product).values({ id: "p", reference: "P", designation: "Consommable", unitCode: "PCE", taxRateId: "TVA20", tracking: "lot" });
  const [lot] = await db.insert(schema.stockLot).values({ productId: "p", number: "L1", kind: "lot", expiryDate: "2099-01-01" }).returning();
  lotId = lot.id;
  await db.insert(schema.stockBalance).values({ productId: "p", warehouse: "A", lotId, qty: "7" });
  const [o] = await db.insert(schema.salesOrder).values({ number: "BC-T-1", customerId: "c1", status: "delivered", orderDate: "2026-01-01", createdByName: "T" }).returning();
  const [l] = await db.insert(schema.salesOrderLine).values({ orderId: o.id, position: 1, productId: "p", designation: "Consommable", quantity: "3", deliveredQty: "3", unitPrice: "10", taxRate: "20", lineHt: "30" }).returning();
  const [d] = await db.insert(schema.delivery).values({ number: "BL-T-1", orderId: o.id, customerId: "c1", deliveryDate: "2026-01-02", createdByName: "T" }).returning();
  deliveryId = d.id;
  const [k] = await db.insert(schema.deliveryPick).values({ deliveryId, orderLineId: l.id, productId: "p", lotId, warehouse: "A", quantity: "3" }).returning();
  pickId = k.id;
});

describe("retours clients", () => {
  it("le retour entre en Quarantaine, avec le lot du bon d'origine", async () => {
    const r = await db.transaction((tx) => createReturn(tx, me, { deliveryId, date: "2026-12-15", reason: "Emballage abîmé", notes: "", lines: [{ pickId, quantity: 2 }] }));
    expect(r.ret.number).toMatch(/^RET-\d{4}-00001$/);
    expect(await qty("Q")).toBe(2);
    expect(await qty("A")).toBe(7);
    const [line] = await db.select().from(schema.customerReturnLine);
    expect(line.lotId).toBe(lotId);
    expect(line.movementId).not.toBeNull();
  });

  it("refuse plus que livré, tous retours confondus", async () => {
    await expect(db.transaction((tx) => createReturn(tx, me, { deliveryId, date: "2026-12-15", reason: "x", notes: "", lines: [{ pickId, quantity: 2 }] }))).rejects.toThrow(/1 seulement restent retournables/);
    await expect(db.transaction((tx) => createReturn(tx, me, { deliveryId, date: "2026-12-15", reason: "x", notes: "", lines: [{ pickId: 9999, quantity: 1 }] }))).rejects.toThrow(/inconnue/);
  });

  it("un bon avec retour ne s'annule pas", async () => {
    await expect(db.transaction((tx) => cancelDelivery(tx, me, deliveryId, "essai"))).rejects.toThrow(/RET-.*dépend de ce bon/);
  });

  it("annulation du retour : le stock quitte la Quarantaine ; la quantité redevient retournable", async () => {
    const [r] = await db.select().from(schema.customerReturn);
    await db.transaction((tx) => cancelReturn(tx, me, r.id, "Erreur"));
    expect(await qty("Q")).toBe(0);
    const again = await db.transaction((tx) => createReturn(tx, me, { deliveryId, date: "2026-12-15", reason: "Lot rappelé", notes: "", lines: [{ pickId, quantity: 3 }] }));
    expect(await qty("Q")).toBe(3);
    await db.transaction((tx) => decideReturn(tx, me, again.ret.id, true, "Conforme à la réclamation"));
    const [st] = await db.select().from(schema.customerReturn).where(eq(schema.customerReturn.id, again.ret.id));
    expect(st.status).toBe("accepted");
    await expect(db.transaction((tx) => cancelReturn(tx, me, again.ret.id, "trop tard"))).rejects.toThrow(/encore à examiner/);
    await expect(db.transaction((tx) => decideReturn(tx, me, again.ret.id, false, ""))).rejects.toThrow(/déjà traité/);
  });
});
