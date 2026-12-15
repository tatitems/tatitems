import { daysUntil, LOT_STATE_LABELS, type LotState } from "@/lib/lots";

export function LotBadge({ state }: { state: LotState }) {
  const tone = state === "ok" ? "badge-ok" : state === "soon" ? "badge-accent" : "badge-err";
  return <span className={`badge ${tone}`}>{LOT_STATE_LABELS[state]}</span>;
}

export function ExpiryText({ expiry, today }: { expiry: string | null; today: string }) {
  if (!expiry) return <span className="text-text-3">—</span>;
  const d = daysUntil(expiry, today);
  return (
    <span className={d <= 0 ? "text-err" : ""}>
      {expiry}
      <span className="block text-xs text-text-3">{d <= 0 ? `expiré depuis ${-d} j` : `dans ${d} j`}</span>
    </span>
  );
}
