import { describe, expect, it } from "vitest";
import { lineHt, orderTotals, receptionStatus } from "@/lib/purchase";

describe("commandes fournisseurs", () => {
  it("ligne : quantité × prix − remise, arrondi au centime", () => {
    expect(lineHt({ quantity: 3, unitPrice: 10.005, discountPct: 0, taxRate: 20 })).toBe(30.02);
    expect(lineHt({ quantity: 2, unitPrice: 100, discountPct: 12.5, taxRate: 20 })).toBe(175);
  });

  it("TVA calculée sur le total de chaque taux, transport compris", () => {
    const t = orderTotals(
      [
        { quantity: 1, unitPrice: 0.335, discountPct: 0, taxRate: 20 },
        { quantity: 1, unitPrice: 0.335, discountPct: 0, taxRate: 20 },
        { quantity: 1, unitPrice: 50, discountPct: 0, taxRate: 0 },
      ],
      100,
      20,
      1,
    );
    // Lignes 0,34 + 0,34 + 50 ; transport 100 au taux 20.
    expect(t.ht).toBe(150.68);
    expect(t.taxes).toEqual([{ rate: 20, base: 100.68, tax: 20.14 }]);
    expect(t.ttc).toBe(170.82);
  });

  it("conversion en MAD pour le seuil de validation", () => {
    expect(orderTotals([{ quantity: 10, unitPrice: 1000, discountPct: 0, taxRate: 0 }], 0, 0, 10.85).htMad).toBe(108500);
  });

  it("statut de réception", () => {
    expect(receptionStatus([{ quantity: 2, receivedQty: 0 }])).toBe("sent");
    expect(receptionStatus([{ quantity: 2, receivedQty: 1 }, { quantity: 1, receivedQty: 0 }])).toBe("partial");
    expect(receptionStatus([{ quantity: 2, receivedQty: 2 }])).toBe("received");
  });
});
