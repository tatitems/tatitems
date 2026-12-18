import type { ModuleId } from "@/lib/permissions";

/** ready : écran déjà livré alors que sa phase est en cours. */
export type NavItem = { label: string; href: string; module: ModuleId; phase: number; ready?: boolean };
export type NavSection = { label: string; items: NavItem[] };

/** Menu latéral de la SFD (section 18). Les écrans des phases suivantes apparaissent grisés. */
export const NAVIGATION: NavSection[] = [
  { label: "Accueil", items: [{ label: "Tableau de bord", href: "/", module: "dashboard", phase: 1 }] },
  {
    label: "Catalogue",
    items: [
      { label: "Produits", href: "/catalogue/produits", module: "products", phase: 2, ready: true },
      { label: "Catégories", href: "/catalogue/categories", module: "products", phase: 2, ready: true },
      { label: "Marques", href: "/catalogue/marques", module: "products", phase: 2, ready: true },
    ],
  },
  {
    label: "Stock",
    items: [
      { label: "État du stock", href: "/stock", module: "stock", phase: 2, ready: true },
      { label: "Mouvements", href: "/stock/mouvements", module: "stock", phase: 2, ready: true },
      { label: "Inventaires", href: "/stock/inventaires", module: "stock", phase: 2, ready: true },
      { label: "Lots et séries", href: "/stock/lots", module: "stock", phase: 2, ready: true },
      { label: "Quarantaine", href: "/stock/quarantaine", module: "stock", phase: 2, ready: true },
    ],
  },
  {
    label: "Achats",
    items: [
      { label: "Fournisseurs", href: "/achats/fournisseurs", module: "purchases", phase: 3, ready: true },
      { label: "Commandes fournisseurs", href: "/achats/commandes", module: "purchases", phase: 3, ready: true },
      { label: "Réceptions", href: "/achats/receptions", module: "purchases", phase: 3, ready: true },
      { label: "Factures fournisseurs", href: "/achats/factures", module: "purchases", phase: 3, ready: true },
      { label: "Dossiers d'import", href: "/achats/imports", module: "purchases", phase: 3, ready: true },
    ],
  },
  {
    label: "Ventes",
    items: [
      { label: "Devis", href: "/ventes/devis", module: "sales", phase: 4, ready: true },
      { label: "Commandes", href: "/ventes/commandes", module: "sales", phase: 4, ready: true },
      { label: "Livraisons", href: "/ventes/livraisons", module: "sales", phase: 4, ready: true },
      { label: "Retours", href: "/ventes/retours", module: "sales", phase: 4, ready: true },
      { label: "Factures et avoirs", href: "/ventes/factures", module: "invoicing", phase: 5, ready: true },
    ],
  },
  {
    label: "Finance",
    items: [
      { label: "Paiements clients", href: "/finance/encaissements", module: "payments", phase: 5, ready: true },
      { label: "Paiements fournisseurs", href: "/finance/decaissements", module: "payments", phase: 5, ready: true },
      { label: "Charges", href: "/finance/charges", module: "expenses", phase: 3, ready: true },
      { label: "Trésorerie", href: "/finance/tresorerie", module: "payments", phase: 5, ready: true },
    ],
  },
  {
    label: "CRM",
    items: [
      { label: "Clients", href: "/crm/clients", module: "crm", phase: 4, ready: true },
      { label: "Prospects", href: "/crm/prospects", module: "crm", phase: 6, ready: true },
      { label: "Opportunités", href: "/crm/opportunites", module: "crm", phase: 6, ready: true },
      { label: "Activités", href: "/crm/activites", module: "crm", phase: 6, ready: true },
    ],
  },
  { label: "Rapports", items: [{ label: "Rapports", href: "/rapports", module: "reports", phase: 7, ready: true }] },
  {
    label: "Administration",
    items: [
      { label: "Utilisateurs", href: "/administration/utilisateurs", module: "users", phase: 1 },
      { label: "Rôles et permissions", href: "/administration/roles", module: "users", phase: 1 },
      { label: "Paramètres", href: "/administration/parametres", module: "settings", phase: 1 },
      { label: "Journal d'activité", href: "/administration/journal", module: "audit", phase: 1 },
    ],
  },
];

export const CURRENT_PHASE = 1;
