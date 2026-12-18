import { describe, expect, it } from "vitest";
import { periodRange } from "@/lib/period";

describe("périodes", () => {
  const t = "2026-12-18"; // vendredi
  it("bornes", () => {
    expect(periodRange("today", t)).toEqual({ from: t, to: t });
    expect(periodRange("week", t)).toEqual({ from: "2026-12-14", to: "2026-12-20" });
    expect(periodRange("month", t)).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(periodRange("quarter", "2026-05-10")).toEqual({ from: "2026-04-01", to: "2026-06-30" });
    expect(periodRange("year", t)).toEqual({ from: "2026-01-01", to: "2026-12-31" });
    expect(periodRange("week", "2026-12-20")).toEqual({ from: "2026-12-14", to: "2026-12-20" }); // dimanche
  });
  it("période libre invalide : retombe sur le mois", () => {
    expect(periodRange("custom", t, "2026-02-01", "2026-02-10")).toEqual({ from: "2026-02-01", to: "2026-02-10" });
    expect(periodRange("custom", t, "2026-02-30", "2026-03-01")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(periodRange("custom", t, "2026-03-05", "2026-03-01")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  });
});
