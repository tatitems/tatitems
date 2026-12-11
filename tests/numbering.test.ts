import { beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "@/db/schema";
import { formatDocumentNumber, nextDocumentNumber } from "@/lib/numbering";

let db: NodePgDatabase<typeof schema>;

beforeAll(async () => {
  const pg = drizzle(new PGlite(), { schema });
  await migrate(pg, { migrationsFolder: "./drizzle" });
  db = pg as unknown as NodePgDatabase<typeof schema>;
  await db.insert(schema.documentType).values([
    { code: "FAC", label: "Facture", prefix: "FAC", padding: 5 },
    { code: "DEV", label: "Devis", prefix: "DEV", padding: 5 },
  ]);
  await db.insert(schema.fiscalYear).values([
    { year: 2027, startsOn: "2027-01-01", endsOn: "2027-12-31" },
    { year: 2028, startsOn: "2028-01-01", endsOn: "2028-12-31" },
    { year: 2026, startsOn: "2026-01-01", endsOn: "2026-12-31", closed: true },
  ]);
});

describe("numérotation des documents (décision Q6)", () => {
  it("formate préfixe-année-numéro", () => {
    expect(formatDocumentNumber("FAC", 2027, 1, 5)).toBe("FAC-2027-00001");
    expect(formatDocumentNumber("BL", 2027, 123, 4)).toBe("BL-2027-0123");
  });

  it("attribue des numéros consécutifs, par type et par exercice", async () => {
    expect(await nextDocumentNumber(db, "FAC", 2027)).toBe("FAC-2027-00001");
    expect(await nextDocumentNumber(db, "FAC", 2027)).toBe("FAC-2027-00002");
    expect(await nextDocumentNumber(db, "DEV", 2027)).toBe("DEV-2027-00001");
    expect(await nextDocumentNumber(db, "FAC", 2028)).toBe("FAC-2028-00001");
  });

  it("ne crée pas de trou quand la validation échoue", async () => {
    await expect(
      db.transaction(async (tx) => {
        await nextDocumentNumber(tx, "FAC", 2027);
        throw new Error("validation refusée");
      }),
    ).rejects.toThrow("validation refusée");
    expect(await nextDocumentNumber(db, "FAC", 2027)).toBe("FAC-2027-00003");
  });

  it("ne donne jamais deux fois le même numéro en cas d'appels simultanés", async () => {
    const nums = await Promise.all(Array.from({ length: 20 }, () => db.transaction((tx) => nextDocumentNumber(tx, "DEV", 2028))));
    expect(new Set(nums).size).toBe(20);
  });

  it("refuse un exercice clôturé ou non ouvert, et un type inconnu", async () => {
    await expect(nextDocumentNumber(db, "FAC", 2026)).rejects.toThrow("clôturé");
    await expect(nextDocumentNumber(db, "FAC", 2030)).rejects.toThrow("pas ouvert");
    await expect(nextDocumentNumber(db, "XXX", 2027)).rejects.toThrow("inconnu");
  });
});
