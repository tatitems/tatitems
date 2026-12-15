import { describe, expect, it } from "vitest";
import { ACTIONS, SPECIAL, DEFAULT_ROLES, MODULES } from "@/lib/permissions";

const role = (id: string) => DEFAULT_ROLES.find((r) => r.id === id)!;

describe("rôles modèles (SFD section 13)", () => {
  it("livre les 7 rôles", () => {
    expect(DEFAULT_ROLES.map((r) => r.id).sort()).toEqual(["achats", "admin", "commercial", "direction", "finance", "standard", "stock"]);
  });

  it("donne tous les droits à l'administrateur", () => {
    expect(role("admin").permissions).toHaveLength(MODULES.length * ACTIONS.length + SPECIAL.length);
  });

  it("réserve le stock négatif à l'administrateur (SFD 5.3)", () => {
    for (const r of DEFAULT_ROLES) expect(r.permissions.includes("special:negative_stock")).toBe(r.id === "admin");
  });

  it("masque les coûts au commercial, au stock et à l'utilisateur standard", () => {
    for (const id of ["commercial", "stock", "standard"]) expect(role(id).permissions).not.toContain("special:costs");
    for (const id of ["admin", "direction", "achats", "finance"]) expect(role(id).permissions).toContain("special:costs");
  });

  it("réserve la gestion des comptes et des paramètres à l'administrateur", () => {
    for (const r of DEFAULT_ROLES.filter((r) => r.id !== "admin")) {
      expect(r.permissions.filter((p) => /^(users|settings):(create|edit|delete)$/.test(p))).toEqual([]);
    }
  });

  it("n'a pas de doublon", () => {
    for (const r of DEFAULT_ROLES) expect(new Set(r.permissions).size).toBe(r.permissions.length);
  });
});
