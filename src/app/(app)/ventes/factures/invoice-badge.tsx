import { INVOICE_STATUS, displayStatus } from "@/lib/invoice-rules";

type Inv = { status: string; kind: string; totalTtc: string; paidAmount: string; dueDate: string };

/** Pastille d'état d'une facture. Le pro forma n'a pas d'état de paiement. */
export function InvoiceBadge({ inv, today }: { inv: Inv; today: string }) {
  if (inv.kind === "credit_note") return <span className="badge badge-ok">Avoir</span>;
  if (inv.kind === "proforma") return <span className="badge">{inv.status === "draft" ? "Brouillon" : "Pro forma"}</span>;
  const st = displayStatus(inv, today);
  return <span className={`badge ${INVOICE_STATUS[st].tone}`}>{INVOICE_STATUS[st].label}</span>;
}
