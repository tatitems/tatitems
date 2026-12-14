import { describe, expect, it } from "vitest";
import { priceTtc, toCents, vatCents } from "@/lib/pricing";

describe("calcul des prix", () => {
  it("convertit en centimes avec arrondi demi vers le haut", () => {
    expect(toCents("12.5")).toBe(1250);
    expect(toCents("12,345")).toBe(1235);
    expect(toCents("12.344")).toBe(1234);
    expect(toCents("0.1")).toBe(10);
    expect(() => toCents("12a")).toThrow();
  });

  it("calcule la TVA et le TTC sans erreur d'arrondi", () => {
    expect(priceTtc("100", "20")).toBe("120.00");
    expect(priceTtc("0.10", "20")).toBe("0.12");
    expect(priceTtc("19.99", "20.00")).toBe("23.99"); // 3.998 → 4.00
    expect(priceTtc("1234.56", "7")).toBe("1320.98"); // 86.4192 → 86.42
    expect(vatCents(1, 20)).toBe(0);
  });
});
