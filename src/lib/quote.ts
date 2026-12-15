import { lineHt, orderTotals } from "@/lib/purchase";

/** Statuts et règles des devis (SFD 9.1, 9.2), sans accès à la base : testables seuls. */
export const QUOTE_STATUS = {
  draft: { label: "Brouillon", tone: "" },
  pending: { label: "À valider (remise)", tone: "badge-accent" },
  approved: { label: "Validé", tone: "badge-ok" },
  sent: { label: "Envoyé", tone: "badge-ok" },
  accepted: { label: "Accepté", tone: "badge-ok" },
  refused: { label: "Refusé", tone: "" },
  revised: { label: "Remplacé par une version", tone: "" },
  cancelled: { label: "Annulé", tone: "" },
  expired: { label: "Expiré", tone: "badge-accent" },
} as const;
export type QuoteStatus = keyof typeof QUOTE_STATUS;
export const isQuoteStatus = (s: string): s is QuoteStatus => s in QUOTE_STATUS;

/** Modifiable tant qu'il n'est pas validé. */
export const QUOTE_EDITABLE: QuoteStatus[] = ["draft", "pending"];
/** Validité par défaut, en jours. */
export const QUOTE_VALIDITY_DAYS = 30;

export const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** « Expiré » n'est pas stocké : un devis validé ou envoyé dont la date de validité est passée est expiré. */
export function effectiveStatus(status: string, validUntil: string, today: string): string {
  return (status === "approved" || status === "sent") && validUntil < today ? "expired" : status;
}

/** Remise d'un client : la sienne, sinon celle de sa catégorie (Q10). */
export function customerDiscount(own: string | number | null | undefined, category: string | number | null | undefined) {
  if (own != null && own !== "") return Number(own);
  return Number(category ?? 0);
}

/** Une remise supérieure au maximum demande la validation de la direction. */
export const needsDirection = (maxDiscount: number, limit: number) => maxDiscount > limit + 1e-9;

export const maxDiscountOf = (lines: { discountPct: number }[]) => lines.reduce((m, l) => Math.max(m, l.discountPct), 0);

/** Totaux d'un devis en dirhams : TVA par taux sur le total (Q5), pas de transport. */
export const quoteTotals = (lines: { quantity: number; unitPrice: number; discountPct: number; taxRate: number }[]) => orderTotals(lines, 0, 0, 1);
export { lineHt };

/** Total TTC du devis comparé au plafond de crédit du client, encours en plus. L'encours viendra des factures impayées (phase 5). */
export function creditAlert(creditLimit: number | null, exposure: number, ttc: number) {
  if (creditLimit == null) return null;
  const total = Math.round((exposure + ttc) * 100) / 100;
  return total > creditLimit ? { limit: creditLimit, total } : null;
}
