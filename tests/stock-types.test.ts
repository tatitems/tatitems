import { describe, expect, it } from "vitest";
import { parseQty, weightedAverage } from "@/lib/stock-types";

describe("coût moyen pondéré (Q3)", () => {
  it("premier coût = coût d'entrée", () => {
    expect(weightedAverage(0, null, 10, 100)).toBe(100);
  });
  it("pondère par les quantités", () => {
    // 10 à 100 + 30 à 140 → (1000 + 4200) / 40 = 130
    expect(weightedAverage(10, 100, 30, 140)).toBe(130);
  });
  it("une sortie au coût moyen ne change pas le coût moyen", () => {
    expect(weightedAverage(40, 130, -15, 130)).toBe(130);
  });
  it("l'annulation d'une entrée retire son coût", () => {
    expect(weightedAverage(40, 130, -30, 140)).toBe(100);
  });
  it("entrée sans coût connu : coût moyen inchangé", () => {
    expect(weightedAverage(10, 100, 5, null)).toBe(100);
  });
  it("stock vidé : on garde le dernier coût moyen", () => {
    expect(weightedAverage(10, 100, -10, 100)).toBe(100);
  });
});

describe("saisie des quantités", () => {
  it("accepte virgule et point, refuse zéro et négatif", () => {
    expect(parseQty("2,5")).toBe(2.5);
    expect(parseQty("10")).toBe(10);
    expect(parseQty("0")).toBeNull();
    expect(parseQty("-1")).toBeNull();
    expect(parseQty("1.2345")).toBeNull();
  });
});
