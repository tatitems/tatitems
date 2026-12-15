import { beforeAll, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import ExcelJS from "exceljs";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "@/db/schema";
import type { CurrentUser } from "@/lib/authz";

// Les importeurs lisent la base par la transaction reçue ; le module @/db réel ouvrirait une connexion PostgreSQL.
vi.mock("@/db", async () => ({ schema: await import("@/db/schema"), db: {} }));

const { buildTemplate, cellText, isoDate, readSheet, yesNo } = await import("@/lib/excel");
const { productImporter } = await import("@/lib/imports/products");
const { stockImporter } = await import("@/lib/imports/stock");
const { supplierImporter } = await import("@/lib/imports/suppliers");
const { customerImporter } = await import("@/lib/imports/customers");

let db: NodePgDatabase<typeof schema>;
const me = { id: "u1", name: "Testeur", permissions: new Set(["special:costs"]) } as unknown as CurrentUser;

beforeAll(async () => {
  const pg = drizzle(new PGlite(), { schema });
  await migrate(pg, { migrationsFolder: "./drizzle" });
  db = pg as unknown as NodePgDatabase<typeof schema>;
  const y = Number(new Intl.DateTimeFormat("en", { timeZone: "Africa/Casablanca", year: "numeric" }).format(new Date()));
  await db.insert(schema.user).values({ id: "u1", name: "Testeur", email: "t@t.t", emailVerified: true, createdAt: new Date(), updatedAt: new Date() });
  await db.insert(schema.fiscalYear).values({ year: y, startsOn: `${y}-01-01`, endsOn: `${y}-12-31` });
  await db.insert(schema.documentType).values({ code: "MVT", label: "Mouvement", prefix: "MVT" });
  await db.insert(schema.taxRate).values({ id: "TVA20", label: "TVA 20 %", rate: "20" });
  await db.insert(schema.unit).values({ code: "PCE", label: "Pièce" });
  await db.insert(schema.currency).values([{ code: "MAD", name: "Dirham" }, { code: "EUR", name: "Euro" }]);
  await db.insert(schema.category).values({ name: "Instruments chirurgicaux" });
  await db.insert(schema.warehouse).values([
    { code: "PRINC", name: "Dépôt principal" },
    { code: "QUAR", name: "Quarantaine", quarantine: true },
  ]);
});

const row = (line: number, values: Record<string, string>) => ({ line, values });

describe("lecture Excel", () => {
  it("convertit dates, oui/non et cellules", () => {
    expect(isoDate("31/03/2027")).toBe("2027-03-31");
    expect(isoDate("2027-02-30")).toBeNull();
    expect(isoDate("")).toBe("");
    expect(yesNo("Oui")).toBe(true);
    expect(yesNo("")).toBe(false);
    expect(yesNo("peut-être")).toBeNull();
    expect(cellText(new Date(Date.UTC(2027, 2, 31)))).toBe("2027-03-31");
    expect(cellText({ richText: [{ text: "A" }, { text: "B" }] })).toBe("AB");
    expect(cellText(0.1 + 0.2)).toBe("0.3");
  });

  it("relit un modèle rempli, en-têtes reconnus malgré l'astérisque", async () => {
    const cols = [
      { key: "reference", label: "Référence", required: true, hint: "" },
      { key: "quantity", label: "Quantité", required: true, hint: "" },
    ];
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await buildTemplate("Stock", cols)) as unknown as ArrayBuffer);
    const ws = wb.worksheets[0];
    ws.getRow(2).values = ["P1", 4];
    ws.getRow(4).values = ["P2", 1.5];
    const file = new File([Buffer.from(await wb.xlsx.writeBuffer())], "t.xlsx");
    const rows = await readSheet(file, cols);
    expect(rows).toEqual([row(2, { reference: "P1", quantity: "4" }), row(4, { reference: "P2", quantity: "1.5" })]);
    await expect(readSheet(new File(["pas un zip"], "t.xlsx"), cols)).rejects.toThrow(/pas un classeur/);
  });
});

describe("import des produits", () => {
  it("crée les nouveaux, signale les erreurs ligne par ligne, ignore l'existant", async () => {
    const out = await db.transaction((tx) =>
      productImporter.run(tx, me, [
        row(2, { reference: "OZ-1", designation: "Machine à ozone", category: "instruments chirurgicaux", brand: "Marque X", salePrice: "12 500,50", taxRate: "20%", unit: "Pièce", tracking: "", expiry: "", customMade: "", regDate: "", manufacturerRef: "", barcode: "", description: "", purchasePrice: "9000", minStock: "", maxStock: "", regNumber: "" }),
        row(3, { reference: "OZ-1", designation: "Doublon", salePrice: "1", taxRate: "20", unit: "PCE" } as Record<string, string>),
        row(4, { reference: "BAD REF", designation: "X", category: "Inconnue", salePrice: "abc", taxRate: "7", unit: "KG", tracking: "lot", expiry: "oui", customMade: "", regDate: "", brand: "", manufacturerRef: "", barcode: "", description: "", purchasePrice: "", minStock: "", maxStock: "", regNumber: "" }),
      ]),
    );
    expect(out.ready).toBe(1);
    expect(out.errors.map((e) => e.line)).toEqual([3, 4]);
    const msgs = out.errors[1].messages.join(" | ");
    expect(msgs).toMatch(/Catégorie/);
    expect(msgs).toMatch(/Unité/);
    expect(msgs).toMatch(/TVA/);
    expect(msgs).toMatch(/Prix de vente/);
    const [p] = await db.select().from(schema.product).where(eq(schema.product.reference, "OZ-1"));
    expect(Number(p.salePrice)).toBe(12500.5);
    expect(Number(p.purchasePrice)).toBe(9000);

    const again = await db.transaction((tx) => productImporter.run(tx, me, [row(2, { reference: "oz-1", designation: "Encore", salePrice: "1", taxRate: "20", unit: "PCE" } as Record<string, string>)]));
    expect(again.ready).toBe(0);
    expect(again.skipped).toHaveLength(1);
  });
});

describe("reprise du stock initial", () => {
  it("passe par des entrées initiales et ne double pas le stock au second import", async () => {
    await db.insert(schema.product).values({ id: "lot1", reference: "LOT-1", designation: "Consommable", unitCode: "PCE", taxRateId: "TVA20", tracking: "lot", expiryManaged: true });
    const lines = [
      row(2, { reference: "OZ-1", warehouse: "PRINC", location: "A-01", quantity: "3", unitCost: "", lot: "", expiryDate: "", mfgDate: "" }),
      row(3, { reference: "LOT-1", warehouse: "Dépôt principal", location: "", quantity: "10", unitCost: "4,5", lot: "L1", expiryDate: "31/12/2027", mfgDate: "" }),
    ];
    const first = await db.transaction((tx) => stockImporter.run(tx, me, lines));
    expect(first).toMatchObject({ ready: 2, errors: [] });
    const moves = await db.select().from(schema.stockMovement);
    expect(moves.every((m) => m.type === "initial" && m.status === "validated")).toBe(true);
    expect(Number(moves.find((m) => m.toLocation === "A-01")?.unitCost)).toBe(9000);

    const second = await db.transaction((tx) => stockImporter.run(tx, me, lines));
    expect(second.ready).toBe(0);
    expect(second.skipped).toHaveLength(2);

    const bad = await db.transaction((tx) =>
      stockImporter.run(tx, me, [
        row(2, { reference: "LOT-1", warehouse: "PRINC", location: "", quantity: "1", unitCost: "", lot: "", expiryDate: "", mfgDate: "" }),
        row(3, { reference: "OZ-1", warehouse: "QUAR", location: "", quantity: "0", unitCost: "", lot: "", expiryDate: "", mfgDate: "" }),
        row(4, { reference: "NOPE", warehouse: "PRINC", location: "", quantity: "1", unitCost: "", lot: "", expiryDate: "", mfgDate: "" }),
      ]),
    );
    expect(bad.ready).toBe(0);
    expect(bad.errors.map((e) => e.messages.join(" "))).toEqual([
      expect.stringMatching(/lot obligatoire.*expiration obligatoire/),
      expect.stringMatching(/Quarantaine.*Quantité/),
      expect.stringMatching(/inconnue au catalogue/),
    ]);
  });
});

describe("import des fournisseurs", () => {
  it("pays par nom, code FRS suivi, doublons ignorés", async () => {
    const base = { legalName: "", address: "", city: "", phone: "", email: "", website: "", contactName: "", contactPhone: "", contactEmail: "", ice: "", taxId: "", rc: "", paymentTerms: "", paymentDays: "", bankName: "", iban: "", swift: "", docLanguage: "", leadTimeDays: "", notes: "" };
    const out = await db.transaction((tx) =>
      supplierImporter.run(tx, me, [
        row(2, { ...base, tradeName: "Fabricant Brésil", country: "Brésil", currency: "eur" }),
        row(3, { ...base, tradeName: "Grossiste Rabat", country: "MA", currency: "MAD", ice: "001234567000089", docLanguage: "français" }),
        row(4, { ...base, tradeName: "fabricant brésil", country: "BR", currency: "EUR" }),
        row(5, { ...base, tradeName: "Mauvais", country: "Atlantide", currency: "XYZ", ice: "12" }),
      ]),
    );
    expect(out.ready).toBe(2);
    expect(out.errors.map((e) => e.line)).toEqual([4, 5]);
    expect(out.errors[1].messages.join(" ")).toMatch(/Pays.*Devise.*ICE/);
    const rows = await db.select().from(schema.supplier).orderBy(schema.supplier.code);
    expect(rows.map((r) => [r.code, r.country, r.docLanguage])).toEqual([
      ["FRS-0001", "BR", "en"],
      ["FRS-0002", "MA", "fr"],
    ]);
    const again = await db.transaction((tx) => supplierImporter.run(tx, me, [row(2, { ...base, tradeName: "Autre nom", country: "MA", currency: "MAD", ice: "001234567000089" })]));
    expect(again.skipped[0].reason).toMatch(/FRS-0002/);
  });
});

describe("import des clients", () => {
  it("catégorie par nom, code CLI suivi, doublons et erreurs", async () => {
    await db.insert(schema.customerCategory).values([{ name: "Cabinets dentaires", discountPct: "5" }, { name: "Cliniques" }]);
    const base = { sector: "", ice: "", taxId: "", rc: "", address: "", city: "", phone: "", email: "", contactName: "", contactRole: "", paymentTerms: "", paymentDays: "", creditLimit: "", discountPct: "", notes: "" };
    const out = await db.transaction((tx) =>
      customerImporter.run(tx, me, [
        row(2, { ...base, name: "Cabinet Dr Alami", categoryId: "cabinets DENTAIRES", creditLimit: "20 000,50", paymentDays: "30" }),
        row(3, { ...base, name: "Clinique Atlas", categoryId: "", ice: "001234567000089" }),
        row(4, { ...base, name: "cabinet dr alami" }),
        row(5, { ...base, name: "Mauvais", categoryId: "Hôtels", ice: "12", discountPct: "150" }),
      ]),
    );
    expect(out.ready).toBe(2);
    expect(out.errors.map((e) => e.line)).toEqual([4, 5]);
    expect(out.errors[1].messages.join(" ")).toMatch(/Catégorie.*ICE.*Remise/);
    const rows = await db.select().from(schema.customer).orderBy(schema.customer.code);
    expect(rows.map((r) => [r.code, r.categoryId == null ? null : 1, r.creditLimit])).toEqual([
      ["CLI-0001", 1, "20000.50"],
      ["CLI-0002", null, null],
    ]);
    const again = await db.transaction((tx) => customerImporter.run(tx, me, [row(2, { ...base, name: "Autre nom", ice: "001234567000089" })]));
    expect(again.skipped[0].reason).toMatch(/CLI-0002/);
  });
});
