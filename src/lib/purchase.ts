/** Règles de calcul et statuts des commandes fournisseurs (SFD 7.3), sans accès à la base : testables seules. */

export const PO_STATUS = {
  draft: { label: "Brouillon", tone: "" },
  pending: { label: "En attente de validation", tone: "badge-accent" },
  approved: { label: "Validée", tone: "badge-ok" },
  sent: { label: "Envoyée", tone: "badge-ok" },
  partial: { label: "Partiellement réceptionnée", tone: "badge-accent" },
  received: { label: "Réceptionnée", tone: "badge-ok" },
  cancelled: { label: "Annulée", tone: "" },
} as const;
export type PoStatus = keyof typeof PO_STATUS;
export const isPoStatus = (s: string): s is PoStatus => s in PO_STATUS;

/** Une commande se modifie tant qu'elle n'est pas validée. */
export const EDITABLE: PoStatus[] = ["draft", "pending"];
/** Annulable tant que rien n'a été réceptionné. */
export const CANCELLABLE: PoStatus[] = ["draft", "pending", "approved", "sent"];

export type LineInput = { quantity: number; unitPrice: number; discountPct: number; taxRate: number };

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export const lineHt = (l: LineInput) => r2(l.quantity * l.unitPrice * (1 - l.discountPct / 100));

/**
 * Totaux d'une commande. La TVA se calcule sur le total de chaque taux (décision Q5), pas ligne par ligne.
 * Les frais de transport s'ajoutent au HT avec leur propre taux.
 */
export function orderTotals(lines: LineInput[], shippingCost: number, shippingTaxRate: number, exchangeRate: number) {
  const byRate = new Map<number, number>();
  let ht = 0;
  for (const l of lines) {
    const v = lineHt(l);
    ht += v;
    byRate.set(l.taxRate, (byRate.get(l.taxRate) ?? 0) + v);
  }
  if (shippingCost) {
    ht += shippingCost;
    byRate.set(shippingTaxRate, (byRate.get(shippingTaxRate) ?? 0) + shippingCost);
  }
  ht = r2(ht);
  const taxes = [...byRate.entries()]
    .filter(([rate]) => rate > 0)
    .sort((a, b) => b[0] - a[0])
    .map(([rate, base]) => ({ rate, base: r2(base), tax: r2((r2(base) * rate) / 100) }));
  const tax = r2(taxes.reduce((s, t) => s + t.tax, 0));
  return { ht, taxes, tax, ttc: r2(ht + tax), htMad: r2(ht * exchangeRate) };
}

/** Statut de réception d'après les quantités reçues (étape suivante : réceptions). */
export function receptionStatus(lines: { quantity: number; receivedQty: number }[]): "sent" | "partial" | "received" {
  const any = lines.some((l) => l.receivedQty > 0);
  const all = lines.every((l) => l.receivedQty >= l.quantity);
  return all ? "received" : any ? "partial" : "sent";
}

export function formatMoney(v: number | string | null | undefined, currency: string) {
  if (v == null || v === "") return "—";
  return `${new Intl.NumberFormat("fr-MA", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(v))} ${currency}`;
}
