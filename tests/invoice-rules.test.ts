import { describe, expect, it } from "vitest";
import { amountInWords, depositLines, displayStatus, dueDateFor, integerInWords, remaining } from "@/lib/invoice-rules";

describe("montant en lettres", () => {
  it("nombres français", () => {
    const cases: [number, string][] = [
      [0, "zéro"],
      [1, "un"],
      [21, "vingt et un"],
      [31, "trente et un"],
      [70, "soixante-dix"],
      [71, "soixante et onze"],
      [77, "soixante-dix-sept"],
      [80, "quatre-vingts"],
      [81, "quatre-vingt-un"],
      [91, "quatre-vingt-onze"],
      [100, "cent"],
      [101, "cent un"],
      [180, "cent quatre-vingts"],
      [200, "deux cents"],
      [201, "deux cent un"],
      [1000, "mille"],
      [1001, "mille un"],
      [2000, "deux mille"],
      [80000, "quatre-vingt mille"],
      [200000, "deux cent mille"],
      [1200, "mille deux cents"],
      [1_000_000, "un million"],
      [2_000_000, "deux millions"],
      [1_250_300, "un million deux cent cinquante mille trois cents"],
    ];
    for (const [n, w] of cases) expect(integerInWords(n)).toBe(w);
  });

  it("dirhams et centimes", () => {
    expect(amountInWords(1234.56)).toBe("Mille deux cent trente-quatre dirhams et cinquante-six centimes");
    expect(amountInWords(1)).toBe("Un dirham");
    expect(amountInWords(0.5)).toBe("Zéro dirham et cinquante centimes");
    expect(amountInWords(2040)).toBe("Deux mille quarante dirhams");
    expect(amountInWords(1700.01)).toBe("Mille sept cents dirhams et un centime");
  });
});

describe("règles des factures", () => {
  it("statut affiché : payée, partielle, en retard", () => {
    const base = { status: "validated", totalTtc: "1000.00", paidAmount: "0", dueDate: "2026-12-20" };
    expect(displayStatus(base, "2026-12-15")).toBe("validated");
    expect(displayStatus({ ...base, status: "sent" }, "2026-12-15")).toBe("sent");
    expect(displayStatus({ ...base, paidAmount: "400" }, "2026-12-15")).toBe("partial");
    expect(displayStatus(base, "2026-12-21")).toBe("overdue");
    expect(displayStatus({ ...base, paidAmount: "400" }, "2026-12-21")).toBe("overdue");
    expect(displayStatus({ ...base, paidAmount: "1000" }, "2026-12-21")).toBe("paid");
    expect(displayStatus({ ...base, status: "draft" }, "2027-01-01")).toBe("draft");
    expect(displayStatus({ ...base, status: "cancelled" }, "2027-01-01")).toBe("cancelled");
    expect(remaining("1000.00", "999.995")).toBe(0);
  });

  it("échéance et acompte par taux de TVA", () => {
    expect(dueDateFor("2026-12-15", 30)).toBe("2027-01-14");
    expect(dueDateFor("2026-12-15", null)).toBe("2026-12-15");
    const l = depositLines([{ rate: 20, base: 5000 }, { rate: 0, base: 1000 }], 30, "BC-2026-00002");
    expect(l.map((x) => [x.taxRate, x.unitPrice])).toEqual([[20, 1500], [0, 300]]);
    expect(l[0].designation).toContain("(TVA 20 %)");
    expect(depositLines([{ rate: 20, base: 5000 }], 30, "BC-1")[0].designation).not.toContain("TVA");
  });
});

import { creditQuantities } from "@/lib/invoice-rules";
describe("avoir d'un retour", () => {
  it("répartit les quantités par produit sur les lignes, dans la limite créditable", () => {
    const lines = [{ id: 1, productId: "a", left: 2 }, { id: 2, productId: "a", left: 5 }, { id: 3, productId: "b", left: 1 }];
    expect(creditQuantities([{ productId: "a", quantity: 3 }], lines)).toEqual({ lines: [{ lineId: 1, quantity: 2 }, { lineId: 2, quantity: 1 }], missing: [] });
    expect(creditQuantities([{ productId: "b", quantity: 2 }], lines).missing).toEqual(["b"]);
    expect(creditQuantities([{ productId: "z", quantity: 1 }], lines).missing).toEqual(["z"]);
  });
});
