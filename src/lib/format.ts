const TZ = "Africa/Casablanca";

// Dates enregistrées en UTC, affichées à l'heure du Maroc (SFD 22.3).
export function formatDateTime(d: Date | string | null | undefined) {
  if (!d) return "—";
  return new Intl.DateTimeFormat("fr-MA", { dateStyle: "short", timeStyle: "short", timeZone: TZ }).format(new Date(d));
}

export function formatDate(d: Date | string | null | undefined) {
  if (!d) return "—";
  return new Intl.DateTimeFormat("fr-MA", { dateStyle: "medium", timeZone: TZ }).format(new Date(d));
}
