import { isPoStatus, PO_STATUS } from "@/lib/purchase";

export function PoBadge({ status }: { status: string }) {
  const s = isPoStatus(status) ? PO_STATUS[status] : { label: status, tone: "" };
  return <span className={`badge ${s.tone}`}>{s.label}</span>;
}
