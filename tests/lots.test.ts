import { describe, expect, it } from "vitest";
import { daysUntil, lotState, unsellableReason } from "@/lib/lots";

describe("lots (SFD 5.5)", () => {
  const today = "2026-12-15";

  it("compte les jours jusqu'à l'expiration", () => {
    expect(daysUntil("2026-12-16", today)).toBe(1);
    expect(daysUntil("2027-03-15", today)).toBe(90);
    expect(daysUntil("2026-12-01", today)).toBe(-14);
  });

  it("classe les lots", () => {
    expect(lotState({ blocked: false, expiryDate: null }, today, 90)).toBe("ok");
    expect(lotState({ blocked: false, expiryDate: "2027-03-15" }, today, 90)).toBe("soon");
    expect(lotState({ blocked: false, expiryDate: "2027-03-16" }, today, 90)).toBe("ok");
    expect(lotState({ blocked: false, expiryDate: "2026-12-15" }, today, 90)).toBe("expired");
    expect(lotState({ blocked: true, expiryDate: "2030-01-01" }, today, 90)).toBe("blocked");
  });

  it("refuse la remise en vente d'un lot bloqué ou expiré", () => {
    expect(unsellableReason({ number: "L1", blocked: true, blockReason: "rappel fabricant", expiryDate: null }, today)).toMatch(/bloqué \(rappel fabricant\)/);
    expect(unsellableReason({ number: "L1", blocked: false, blockReason: "", expiryDate: "2026-12-15" }, today)).toMatch(/expiré/);
    expect(unsellableReason({ number: "L1", blocked: false, blockReason: "", expiryDate: "2026-12-16" }, today)).toBeNull();
  });
});
