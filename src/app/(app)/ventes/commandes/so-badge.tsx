import { isSoStatus, SO_STATUS } from "@/lib/sales-order";

export function SoBadge({ status }: { status: string }) {
  const s = isSoStatus(status) ? SO_STATUS[status] : { label: status, tone: "" };
  return <span className={`badge ${s.tone}`}>{s.label}</span>;
}
