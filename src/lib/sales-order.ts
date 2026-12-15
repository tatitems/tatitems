/** Statuts et règles des commandes clients (SFD 9.3, 9.5), sans accès à la base : testables seuls. */
export const SO_STATUS = {
  draft: { label: "Brouillon", tone: "" },
  pending: { label: "En attente de la direction", tone: "badge-accent" },
  confirmed: { label: "Confirmée", tone: "badge-ok" },
  preparing: { label: "En préparation", tone: "badge-ok" },
  partial: { label: "Partiellement livrée", tone: "badge-accent" },
  delivered: { label: "Livrée", tone: "badge-ok" },
  cancelled: { label: "Annulée", tone: "" },
} as const;
export type SoStatus = keyof typeof SO_STATUS;
export const isSoStatus = (s: string): s is SoStatus => s in SO_STATUS;

export const SO_EDITABLE: SoStatus[] = ["draft", "pending"];
/** Une commande se annule tant que rien n'est livré. */
export const SO_CANCELLABLE: SoStatus[] = ["draft", "pending", "confirmed", "preparing"];
/** Commandes qui tiennent du stock réservé ou de l'encours. */
export const SO_OPEN: SoStatus[] = ["confirmed", "preparing", "partial"];

/** Circuit des implants sur mesure (Q7) : acompte, fabrication, solde, livraison. */
export const CUSTOM_STAGE = {
  none: "—",
  deposit_pending: "Acompte à encaisser",
  deposit_paid: "Acompte encaissé : fabrication à lancer",
  in_production: "En fabrication",
  balance_pending: "Fabriqué : solde à encaisser",
  ready: "Solde payé : prêt à livrer",
} as const;
export type CustomStage = keyof typeof CUSTOM_STAGE;
export const isCustomStage = (s: string): s is CustomStage => s in CUSTOM_STAGE;

/** Étape qui suit une action, ou une erreur claire si l'ordre du circuit n'est pas respecté. */
export function nextStage(stage: string, action: "deposit" | "start" | "finish" | "balance"): CustomStage {
  const rules: Record<typeof action, [CustomStage, CustomStage, string]> = {
    deposit: ["deposit_pending", "deposit_paid", "L'acompte n'est pas attendu à ce stade."],
    start: ["deposit_paid", "in_production", "La fabrication ne se lance qu'après encaissement de l'acompte."],
    finish: ["in_production", "balance_pending", "Aucune fabrication en cours."],
    balance: ["balance_pending", "ready", "Le solde ne s'encaisse qu'une fois la fabrication terminée."],
  };
  const [from, to, msg] = rules[action];
  if (stage !== from) throw new Error(msg);
  return to;
}
/** La livraison d'un implant sur mesure n'a lieu qu'après paiement du solde. */
export const deliverable = (kind: string, stage: string) => kind !== "custom" || stage === "ready";

export const depositAmount = (ttc: number, pct: number) => Math.round(ttc * pct) / 100;

/** Validation de la direction : remise au-delà du maximum, ou plafond de crédit dépassé par l'encours + la commande. */
export function needsDirection(a: { maxDiscount: number; discountLimit: number; creditLimit: number | null; exposure: number; ttc: number }) {
  const reasons: string[] = [];
  if (a.maxDiscount > a.discountLimit + 1e-9) reasons.push(`remise de ${a.maxDiscount} %, au-delà du maximum de ${a.discountLimit} %`);
  if (a.creditLimit != null && Math.round((a.exposure + a.ttc) * 100) / 100 > a.creditLimit) reasons.push("plafond de crédit du client dépassé");
  return reasons;
}

export type FreeBalance = { id: number; free: number; expiry: string | null };
/** Répartition d'une quantité sur les lignes de stock : péremption la plus proche d'abord (FEFO), puis la plus ancienne. */
export function planReservation(balances: FreeBalance[], qty: number) {
  const sorted = [...balances].filter((b) => b.free > 0).sort((a, b) => (a.expiry ?? "9999-12-31").localeCompare(b.expiry ?? "9999-12-31") || a.id - b.id);
  const allocations: { balanceId: number; qty: number }[] = [];
  let left = qty;
  for (const b of sorted) {
    if (left <= 1e-9) break;
    const take = Math.min(b.free, left);
    allocations.push({ balanceId: b.id, qty: take });
    left = Math.round((left - take) * 1000) / 1000;
  }
  return { allocations, missing: left > 1e-9 ? left : 0 };
}
