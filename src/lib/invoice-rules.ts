import { addDays } from "@/lib/quote";

/** Règles pures des factures clients (SFD 10) : statuts, échéance, acompte, montant en lettres. */
export const INVOICE_STATUS = {
  draft: { label: "Brouillon", tone: "" },
  validated: { label: "Validée", tone: "badge-ok" },
  sent: { label: "Envoyée", tone: "badge-ok" },
  partial: { label: "Partiellement payée", tone: "badge-accent" },
  paid: { label: "Payée", tone: "badge-ok" },
  overdue: { label: "En retard", tone: "badge-accent" },
  cancelled: { label: "Annulée par avoir", tone: "" },
} as const;
export type InvoiceStatus = keyof typeof INVOICE_STATUS;
export const isInvoiceStatus = (s: string): s is InvoiceStatus => s in INVOICE_STATUS;

export const KIND_LABEL: Record<string, string> = { invoice: "Facture", proforma: "Facture pro forma", credit_note: "Avoir" };
export const PURPOSE_LABEL: Record<string, string> = { standard: "", deposit: "Facture d'acompte", balance: "Facture de solde" };

const cents = (n: number) => Math.round(n * 100) / 100;

/** Reste à payer d'une facture. */
export const remaining = (total: number | string, paid: number | string) => cents(Number(total) - Number(paid));

/**
 * Statut affiché : « partiellement payée », « payée » et « en retard » découlent des paiements et de l'échéance,
 * ils ne sont pas stockés (SFD 10.2).
 */
export function displayStatus(inv: { status: string; kind?: string; totalTtc: string | number; paidAmount: string | number; dueDate: string }, today: string): InvoiceStatus {
  if (inv.status === "draft" || inv.status === "cancelled") return inv.status;
  const left = remaining(inv.totalTtc, inv.paidAmount);
  if (left <= 0.004) return "paid";
  if (inv.dueDate < today) return "overdue";
  if (Number(inv.paidAmount) > 0) return "partial";
  return inv.status === "sent" ? "sent" : "validated";
}

/** Échéance : date de facture + délai du client (jours) ; sans délai, à réception. */
export const dueDateFor = (invoiceDate: string, days: number | null | undefined) => addDays(invoiceDate, Math.max(0, days ?? 0));

/** Acompte d'une commande sur mesure : une ligne par taux de TVA, au prorata du pourcentage. */
export function depositLines(taxes: { rate: number; base: number }[], pct: number, orderNumber: string) {
  return taxes
    .filter((t) => t.base > 0)
    .map((t) => ({ taxRate: t.rate, unitPrice: cents((t.base * pct) / 100), designation: `Acompte de ${pct} % sur la commande ${orderNumber}${taxes.length > 1 ? ` (TVA ${t.rate} %)` : ""}` }));
}

/* ---- Montant en toutes lettres (français) ---- */
const UNITS = ["zéro", "un", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix", "onze", "douze", "treize", "quatorze", "quinze", "seize", "dix-sept", "dix-huit", "dix-neuf"];
const TENS = ["", "", "vingt", "trente", "quarante", "cinquante", "soixante"];

/** 0 à 99. */
function below100(n: number): string {
  if (n < 20) return UNITS[n];
  if (n < 70) {
    const t = Math.floor(n / 10);
    const u = n % 10;
    return u === 0 ? TENS[t] : u === 1 ? `${TENS[t]} et un` : `${TENS[t]}-${UNITS[u]}`;
  }
  if (n < 80) return n === 71 ? "soixante et onze" : `soixante-${UNITS[n - 60]}`;
  return n === 80 ? "quatre-vingts" : `quatre-vingt-${UNITS[n - 80]}`;
}

/** 0 à 999 ; `final` : « cents » prend son s seulement en fin de nombre. */
function below1000(n: number, final: boolean): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  if (h === 0) return below100(r);
  const head = h === 1 ? "cent" : `${UNITS[h]} cent${r === 0 && final ? "s" : ""}`;
  return r === 0 ? head : `${head} ${below100(r)}`;
}

export function integerInWords(n: number): string {
  if (!Number.isInteger(n) || n < 0 || n > 999_999_999_999) throw new Error("Nombre hors limites.");
  if (n === 0) return "zéro";
  const parts: string[] = [];
  const billions = Math.floor(n / 1e9);
  const millions = Math.floor((n % 1e9) / 1e6);
  const thousands = Math.floor((n % 1e6) / 1e3);
  const rest = n % 1e3;
  if (billions) parts.push(`${below1000(billions, false)} milliard${billions > 1 ? "s" : ""}`);
  if (millions) parts.push(`${below1000(millions, false)} million${millions > 1 ? "s" : ""}`);
  if (thousands) parts.push(thousands === 1 ? "mille" : `${below1000(thousands, false).replace(/quatre-vingts$/, "quatre-vingt")} mille`);
  if (rest) parts.push(below1000(rest, true));
  return parts.join(" ");
}

/** « Mille deux cent trente-quatre dirhams et cinquante-six centimes ». */
export function amountInWords(amount: number, unit = "dirham", sub = "centime"): string {
  const v = Math.round(Math.abs(amount) * 100);
  const whole = Math.floor(v / 100);
  const frac = v % 100;
  const plural = (n: number, w: string) => `${w}${n > 1 ? "s" : ""}`;
  let s = `${integerInWords(whole)} ${plural(whole, unit)}`;
  if (frac) s += ` et ${integerInWords(frac)} ${plural(frac, sub)}`;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * Avoir d'un retour : répartit les quantités retournées (par produit) sur les lignes de la facture,
 * dans l'ordre, sans dépasser ce qui reste créditable sur chaque ligne.
 */
export function creditQuantities(returned: { productId: string; quantity: number }[], lines: { id: number; productId: string | null; left: number }[]) {
  const want = new Map<string, number>();
  for (const r of returned) want.set(r.productId, Math.round(((want.get(r.productId) ?? 0) + r.quantity) * 1000) / 1000);
  const out: { lineId: number; quantity: number }[] = [];
  for (const l of lines) {
    const need = l.productId ? want.get(l.productId) ?? 0 : 0;
    const q = Math.round(Math.min(need, l.left) * 1000) / 1000;
    if (q > 0) {
      out.push({ lineId: l.id, quantity: q });
      want.set(l.productId!, Math.round((need - q) * 1000) / 1000);
    }
  }
  const missing = [...want.entries()].filter(([, v]) => v > 0.0005);
  return { lines: out, missing: missing.map(([productId]) => productId) };
}
