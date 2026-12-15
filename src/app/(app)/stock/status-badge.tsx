import { STATUS_LABELS } from "@/lib/stock-types";

export function StatusBadge({ status }: { status: string }) {
  const tone = status === "validated" ? "badge-ok" : status === "pending" || status === "in_transit" ? "badge-accent" : "";
  return <span className={`badge ${tone}`}>{STATUS_LABELS[status] ?? status}</span>;
}
