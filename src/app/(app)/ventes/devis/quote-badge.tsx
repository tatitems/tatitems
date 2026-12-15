import { isQuoteStatus, QUOTE_STATUS } from "@/lib/quote";

export function QuoteBadge({ status }: { status: string }) {
  const s = isQuoteStatus(status) ? QUOTE_STATUS[status] : { label: status, tone: "" };
  return <span className={`badge ${s.tone}`}>{s.label}</span>;
}
