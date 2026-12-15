import { describe, expect, it } from "vitest";
import { COUNTRIES, countryName, isCountry, isValidIban, isValidRib } from "@/lib/countries";

describe("pays et coordonnées bancaires", () => {
  it("liste les pays en français", () => {
    expect(countryName("MA")).toBe("Maroc");
    expect(countryName("BR")).toBe("Brésil");
    expect(isCountry("ZZ")).toBe(false);
    expect(isCountry("EU")).toBe(false);
    expect(COUNTRIES.length).toBeGreaterThan(240);
  });

  it("contrôle la clé IBAN", () => {
    expect(isValidIban("FR76 3000 6000 0112 3456 7890 189")).toBe(true);
    expect(isValidIban("DE89 3704 0044 0532 0130 00")).toBe(true);
    expect(isValidIban("FR76 3000 6000 0112 3456 7890 188")).toBe(false);
  });

  it("contrôle la clé RIB marocain", () => {
    // 22 chiffres + clé calculée
    const base = "0117800000123456789012";
    let r = 0;
    for (const d of base + "00") r = (r * 10 + Number(d)) % 97;
    const key = String(97 - r).padStart(2, "0");
    expect(isValidRib(base + key)).toBe(true);
    expect(isValidRib(base + (key === "01" ? "02" : "01"))).toBe(false);
    expect(isValidRib("123")).toBe(false);
  });
});
