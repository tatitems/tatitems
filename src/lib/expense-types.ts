/** Statuts et calculs des charges (SFD 8), sans accès à la base : utilisables côté navigateur et testables seuls. */
export const EXPENSE_STATUS = {
  unpaid: { label: "À payer", tone: "badge-accent" },
  partial: { label: "Payée en partie", tone: "badge-accent" },
  paid: { label: "Payée", tone: "badge-ok" },
  cancelled: { label: "Annulée", tone: "" },
} as const;
export type ExpenseStatus = keyof typeof EXPENSE_STATUS;
export const isExpenseStatus = (s: string): s is ExpenseStatus => s in EXPENSE_STATUS;

/** Une charge se modifie tant qu'elle n'est ni soldée ni annulée. */
export const EXPENSE_EDITABLE: ExpenseStatus[] = ["unpaid", "partial"];

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function payStatus(ttc: number, paid: number): "unpaid" | "partial" | "paid" {
  if (paid <= 0) return "unpaid";
  return r2(paid) >= r2(ttc) ? "paid" : "partial";
}

/** Mois AAAA-MM de `from` à `to` inclus. */
export function monthsBetween(from: string, to: string) {
  const out: string[] = [];
  let [y, m] = from.split("-").map(Number);
  const [ty, tm] = to.split("-").map(Number);
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

/** Période précédente (mois ou année) et même période un an plus tôt, pour la comparaison. */
export function comparePeriods(period: string) {
  if (/^\d{4}$/.test(period)) {
    const y = Number(period);
    return { previous: String(y - 1), lastYear: String(y - 1) };
  }
  const [y, m] = period.split("-").map(Number);
  const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
  return { previous: prev, lastYear: `${y - 1}-${String(m).padStart(2, "0")}` };
}

/** Bornes [début, fin] d'une période AAAA ou AAAA-MM. */
export function periodBounds(period: string): [string, string] {
  if (/^\d{4}$/.test(period)) return [`${period}-01-01`, `${period}-12-31`];
  const [y, m] = period.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return [`${period}-01`, `${period}-${String(last).padStart(2, "0")}`];
}
