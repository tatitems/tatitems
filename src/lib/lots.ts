/** Règles des lots et numéros de série (SFD 5.5), sans accès à la base : testables seules. */

/** Date du jour au Maroc, AAAA-MM-JJ. */
export const todayMorocco = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Casablanca" }).format(d);

/** Jours entre aujourd'hui et la date d'expiration (négatif : expiré depuis). */
export function daysUntil(expiry: string, today: string) {
  return Math.round((Date.parse(`${expiry}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
}

export type LotState = "blocked" | "expired" | "soon" | "ok";

/** Un lot expire le jour de sa date d'expiration : il n'est plus vendable ce jour-là. */
export function lotState(lot: { blocked: boolean; expiryDate: string | null }, today: string, alertDays: number): LotState {
  if (lot.blocked) return "blocked";
  if (!lot.expiryDate) return "ok";
  const d = daysUntil(lot.expiryDate, today);
  if (d <= 0) return "expired";
  if (d <= alertDays) return "soon";
  return "ok";
}

export const LOT_STATE_LABELS: Record<LotState, string> = {
  blocked: "Bloqué",
  expired: "Expiré",
  soon: "Expire bientôt",
  ok: "Conforme",
};

/** Lot vendable ou remis en stock vendable : ni bloqué ni expiré (SFD 5.5). Renvoie la raison du refus. */
export function unsellableReason(lot: { number: string; blocked: boolean; blockReason: string; expiryDate: string | null }, today: string) {
  if (lot.blocked) return `Le lot ${lot.number} est bloqué${lot.blockReason ? ` (${lot.blockReason})` : ""}.`;
  if (lot.expiryDate && daysUntil(lot.expiryDate, today) <= 0) return `Le lot ${lot.number} est expiré depuis le ${lot.expiryDate}.`;
  return null;
}
