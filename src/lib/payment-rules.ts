/** Règles pures des encaissements clients (SFD 11), sans accès à la base. */
export const PAY_METHOD = {
  cash: "Espèces",
  transfer: "Virement",
  cheque: "Chèque",
  card: "Carte bancaire",
  lcn: "Effet de commerce (LCN)",
  other: "Autre",
} as const;
export type PayMethod = keyof typeof PAY_METHOD;
export const isPayMethod = (m: string): m is PayMethod => m in PAY_METHOD;

export const PAY_STATUS = {
  received: { label: "Reçu", tone: "badge-accent" },
  deposited: { label: "Remis en banque", tone: "badge-accent" },
  cashed: { label: "Encaissé", tone: "badge-ok" },
  bounced: { label: "Impayé", tone: "badge-accent" },
  cancelled: { label: "Annulé", tone: "" },
} as const;
export type PayStatus = keyof typeof PAY_STATUS;

/** Chèques et effets passent par la banque ; les autres moyens sont encaissés d'emblée. */
export const needsBankFollowUp = (m: PayMethod) => m === "cheque" || m === "lcn";
export const initialStatus = (m: PayMethod): PayStatus => (needsBankFollowUp(m) ? "received" : "cashed");

const NEXT: Record<PayStatus, PayStatus[]> = { received: ["deposited"], deposited: ["cashed", "bounced"], cashed: [], bounced: [], cancelled: [] };
export const canMove = (from: PayStatus, to: PayStatus) => NEXT[from].includes(to);
export const nextStatuses = (from: PayStatus) => NEXT[from];

/** Un paiement impayé ou annulé ne règle plus aucune facture : la créance se rouvre. */
export const counts = (s: string) => s !== "bounced" && s !== "cancelled";

const c = (n: number) => Math.round(n * 100) / 100;

/** Répartition automatique : factures les plus anciennes à échoir d'abord. Le reste est une avance. */
export function autoAllocate(invoices: { id: number; dueDate: string; left: number }[], amount: number) {
  let rest = c(amount);
  const out: { invoiceId: number; amount: number }[] = [];
  for (const i of [...invoices].sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.id - b.id)) {
    if (rest <= 0) break;
    const part = c(Math.min(rest, i.left));
    if (part > 0) {
      out.push({ invoiceId: i.id, amount: part });
      rest = c(rest - part);
    }
  }
  return { allocations: out, advance: rest };
}

/** Contrôle d'une répartition : chaque part positive, dans le reste de sa facture, total dans le paiement. */
export function checkAllocations(amount: number, parts: { invoiceId: number; amount: number; left: number; label: string }[]) {
  const seen = new Set<number>();
  let sum = 0;
  for (const p of parts) {
    if (!(p.amount > 0)) throw new Error(`Montant invalide pour ${p.label}.`);
    if (seen.has(p.invoiceId)) throw new Error(`${p.label} apparaît deux fois.`);
    seen.add(p.invoiceId);
    if (p.amount > p.left + 0.004) throw new Error(`${p.label} : le reste à payer est de ${p.left.toFixed(2)} MAD.`);
    sum = c(sum + p.amount);
  }
  if (sum > amount + 0.004) throw new Error(`Les parts (${sum.toFixed(2)}) dépassent le paiement (${amount.toFixed(2)}).`);
  return { allocated: sum, advance: c(amount - sum) };
}
