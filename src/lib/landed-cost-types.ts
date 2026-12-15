/** Libellés des dossiers d'import (SFD 7.5), sans accès à la base : utilisables côté navigateur. */
export const IMPORT_STATUS = {
  open: { label: "Ouvert", tone: "badge-accent" },
  closed: { label: "Clôturé (frais répartis)", tone: "badge-ok" },
} as const;

export const COST_CATEGORIES = {
  transport_intl: "Transport international",
  insurance: "Assurance",
  customs_duty: "Droits de douane",
  transit: "Transit et dédouanement",
  local_transport: "Transport jusqu'au dépôt",
  other: "Autres frais d'approche",
} as const;
export type CostCategory = keyof typeof COST_CATEGORIES;
export const isCostCategory = (c: string): c is CostCategory => c in COST_CATEGORIES;

export type AllocationMethod = "value" | "quantity";
export const METHOD_LABELS: Record<AllocationMethod, string> = {
  value: "Au prorata de la valeur",
  quantity: "Au prorata de la quantité",
};
