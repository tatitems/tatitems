/**
 * Catalogue des modules et actions (SFD module 11).
 * Les permissions sont stockées par rôle (table role_permission) et vérifiées côté serveur.
 */

export const MODULES = [
  { id: "dashboard", label: "Tableau de bord", phase: 7 },
  { id: "products", label: "Catalogue", phase: 2 },
  { id: "stock", label: "Stock et mouvements", phase: 2 },
  { id: "purchases", label: "Achats et fournisseurs", phase: 3 },
  { id: "expenses", label: "Charges", phase: 3 },
  { id: "sales", label: "Ventes", phase: 4 },
  { id: "invoicing", label: "Facturation", phase: 5 },
  { id: "payments", label: "Paiements et trésorerie", phase: 5 },
  { id: "crm", label: "CRM", phase: 6 },
  { id: "reports", label: "Rapports", phase: 7 },
  { id: "users", label: "Utilisateurs et rôles", phase: 1 },
  { id: "settings", label: "Paramètres", phase: 1 },
  { id: "audit", label: "Journal d'activité", phase: 1 },
] as const;

export const ACTIONS = [
  { id: "view", label: "Consulter" },
  { id: "create", label: "Créer" },
  { id: "edit", label: "Modifier" },
  { id: "validate", label: "Valider" },
  { id: "delete", label: "Supprimer" },
  { id: "export", label: "Exporter" },
] as const;

/** Droit transversal : voir prix d'achat, coûts de revient et marges (SFD 13). */
export const SPECIAL = [
  { id: "costs", label: "Voir les prix d'achat et les marges" },
  /** SFD 5.3 : le stock ne devient négatif que sur autorisation explicite d'un administrateur. */
  { id: "negative_stock", label: "Autoriser un stock négatif" },
] as const;

export type ModuleId = (typeof MODULES)[number]["id"];
export type ActionId = (typeof ACTIONS)[number]["id"];
export type Permission = `${ModuleId}:${ActionId}` | `special:${(typeof SPECIAL)[number]["id"]}`;

export const ALL_ACTIONS = ACTIONS.map((a) => a.id) as ActionId[];

export function perm(module: ModuleId, action: ActionId): Permission {
  return `${module}:${action}`;
}

type RoleSeed = {
  id: string;
  name: string;
  description: string;
  permissions: Permission[];
};

const all = (m: ModuleId) => ALL_ACTIONS.map((a) => perm(m, a));
const some = (m: ModuleId, ...a: ActionId[]) => a.map((x) => perm(m, x));

/** Les 7 rôles modèles de la SFD (section 13). Modifiables ensuite dans l'écran Rôles. */
export const DEFAULT_ROLES: RoleSeed[] = [
  {
    id: "admin",
    name: "Administrateur",
    description: "Accès complet, comptes, paramètres, permissions, tous les rapports.",
    permissions: [...MODULES.flatMap((m) => all(m.id)), ...SPECIAL.map((s) => `special:${s.id}` as const)],
  },
  {
    id: "direction",
    name: "Direction",
    description: "Vue globale, validations, indicateurs, suivi commercial et financier.",
    permissions: [
      ...MODULES.filter((m) => !["users", "settings"].includes(m.id)).flatMap((m) =>
        some(m.id, "view", "validate", "export"),
      ),
      ...some("users", "view"),
      ...some("settings", "view"),
      "special:costs",
    ],
  },
  {
    id: "commercial",
    name: "Responsable commercial",
    description: "Clients, prospection, devis, commandes, suivi des ventes.",
    permissions: [
      ...some("dashboard", "view"),
      ...some("products", "view"),
      ...some("stock", "view"),
      ...some("sales", "view", "create", "edit", "export"),
      ...some("crm", "view", "create", "edit", "export"),
      ...some("reports", "view"),
    ],
  },
  {
    id: "stock",
    name: "Responsable stock",
    description: "Produits, réceptions, sorties, transferts, inventaires, Quarantaine.",
    permissions: [
      ...some("dashboard", "view"),
      ...some("products", "view", "create", "edit", "export"),
      ...some("stock", "view", "create", "edit", "validate", "export"),
      ...some("purchases", "view"),
      ...some("sales", "view"),
      ...some("reports", "view"),
    ],
  },
  {
    id: "achats",
    name: "Responsable achats",
    description: "Fournisseurs, commandes d'achat, réceptions, factures fournisseurs, dossiers d'import.",
    permissions: [
      ...some("dashboard", "view"),
      ...some("products", "view", "create", "edit"),
      ...some("stock", "view"),
      ...some("purchases", "view", "create", "edit", "export"),
      ...some("reports", "view"),
      "special:costs",
    ],
  },
  {
    id: "finance",
    name: "Comptable / Finance",
    description: "Facturation, paiements, charges, créances, dettes, rapports financiers.",
    permissions: [
      ...some("dashboard", "view"),
      ...some("sales", "view"),
      ...some("purchases", "view"),
      ...some("expenses", "view", "create", "edit", "export"),
      ...some("invoicing", "view", "create", "edit", "export"),
      ...some("payments", "view", "create", "edit", "export"),
      ...some("reports", "view", "export"),
      "special:costs",
    ],
  },
  {
    id: "standard",
    name: "Utilisateur standard",
    description: "Accès limité aux modules autorisés.",
    permissions: [...some("dashboard", "view")],
  },
];
