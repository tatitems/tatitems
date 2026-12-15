import { INVOICE_STATUS, isInvoiceStatus } from "@/lib/supplier-invoice-status";

export function InvoiceBadge({ status }: { status: string }) {
  const s = isInvoiceStatus(status) ? INVOICE_STATUS[status] : { label: status, tone: "" };
  return <span className={`badge ${s.tone}`}>{s.label}</span>;
}
