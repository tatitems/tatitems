import { describe, expect, it } from "vitest";
import { addDays, creditAlert, customerDiscount, effectiveStatus, maxDiscountOf, needsDirection, quoteTotals } from "@/lib/quote";

describe("devis", () => {
  it("remise : celle du client, sinon celle de sa catégorie", () => {
    expect(customerDiscount("12", "5")).toBe(12);
    expect(customerDiscount(null, "7.50")).toBe(7.5);
    expect(customerDiscount(null, null)).toBe(0);
    expect(customerDiscount("0", "5")).toBe(0);
  });

  it("au-delà de la remise maximale : validation de la direction", () => {
    expect(maxDiscountOf([{ discountPct: 5 }, { discountPct: 12 }])).toBe(12);
    expect(needsDirection(10, 10)).toBe(false);
    expect(needsDirection(10.01, 10)).toBe(true);
  });

  it("expiré = validé ou envoyé après sa date de validité", () => {
    expect(effectiveStatus("sent", "2026-12-14", "2026-12-15")).toBe("expired");
    expect(effectiveStatus("approved", "2026-12-15", "2026-12-15")).toBe("approved");
    expect(effectiveStatus("draft", "2026-01-01", "2026-12-15")).toBe("draft");
    expect(effectiveStatus("accepted", "2026-01-01", "2026-12-15")).toBe("accepted");
    expect(addDays("2026-12-15", 30)).toBe("2027-01-14");
  });

  it("totaux : TVA par taux sur le total", () => {
    const t = quoteTotals([
      { quantity: 3, unitPrice: 100, discountPct: 10, taxRate: 20 },
      { quantity: 1, unitPrice: 50, discountPct: 0, taxRate: 0 },
    ]);
    expect(t.ht).toBe(320);
    expect(t.tax).toBe(54);
    expect(t.ttc).toBe(374);
  });

  it("alerte de plafond de crédit", () => {
    expect(creditAlert(null, 0, 1e6)).toBeNull();
    expect(creditAlert(30000, 20000, 9000)).toBeNull();
    expect(creditAlert(30000, 20000, 10000.01)).toEqual({ limit: 30000, total: 30000.01 });
  });
});
