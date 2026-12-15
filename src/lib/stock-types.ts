/**
 * Types de mouvements (SFD 6). « manual » : saisissable dans l'écran Mouvements ;
 * les autres viennent des modules Achats et Ventes (phases 3 et 4) ou des contre-mouvements.
 */
export type MovementFamily = "in" | "out" | "transfer";

export type MovementTypeDef = {
  label: string;
  family: MovementFamily;
  manual: boolean;
  /** Motif obligatoire. */
  reason?: boolean;
  /** Validation d'un responsable stock ou de la direction (droit stock:validate). */
  approval?: boolean;
};

export const MOVEMENT_TYPES = {
  initial: { label: "Entrée initiale", family: "in", manual: true },
  adjust_in: { label: "Régularisation positive", family: "in", manual: true, reason: true, approval: true },
  reception: { label: "Réception fournisseur", family: "in", manual: false },
  customer_return: { label: "Retour client", family: "in", manual: false },
  internal_use: { label: "Utilisation interne", family: "out", manual: true, reason: true },
  damaged: { label: "Produit endommagé", family: "out", manual: true, reason: true },
  expired: { label: "Produit périmé", family: "out", manual: true, reason: true },
  scrap: { label: "Mise au rebut", family: "out", manual: true, reason: true, approval: true },
  adjust_out: { label: "Régularisation négative", family: "out", manual: true, reason: true, approval: true },
  delivery: { label: "Livraison client", family: "out", manual: false },
  supplier_return: { label: "Retour fournisseur", family: "out", manual: false },
  transfer_wh: { label: "Transfert entre dépôts", family: "transfer", manual: true },
  transfer_loc: { label: "Changement d'emplacement", family: "transfer", manual: true },
  quarantine_in: { label: "Mise en Quarantaine", family: "transfer", manual: true, reason: true },
  quarantine_release: { label: "Libération de Quarantaine", family: "transfer", manual: true, reason: true, approval: true },
  reversal: { label: "Contre-mouvement", family: "transfer", manual: false, reason: true },
} as const satisfies Record<string, MovementTypeDef>;

export type MovementType = keyof typeof MOVEMENT_TYPES;

export const isMovementType = (t: string): t is MovementType => t in MOVEMENT_TYPES;

export const typeLabel = (t: string) => (isMovementType(t) ? MOVEMENT_TYPES[t].label : t);

export const STATUS_LABELS: Record<string, string> = {
  pending: "À valider",
  validated: "Validé",
  in_transit: "En transit",
  rejected: "Refusé",
};

/** Coût moyen unitaire pondéré après entrée (q > 0) ou sortie (q < 0) de q unités au coût c. */
export function weightedAverage(stockQty: number, avg: number | null, q: number, c: number | null): number | null {
  if (c == null) return avg;
  if (avg == null || stockQty <= 0) return q > 0 ? round4(c) : avg;
  const newQty = stockQty + q;
  if (newQty <= 0) return avg;
  return round4((stockQty * avg + q * c) / newQty);
}

const round4 = (n: number) => Math.round(n * 10000) / 10000;

/** Quantités saisies : point ou virgule, 3 décimales au plus. */
export function parseQty(v: string): number | null {
  const s = v.trim().replace(/\s/g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,3})?$/.test(s)) return null;
  const n = Number(s);
  return n > 0 ? n : null;
}

export const fmtQty = (v: string | number | null | undefined) =>
  v == null ? "—" : new Intl.NumberFormat("fr-MA", { maximumFractionDigits: 3 }).format(Number(v));
