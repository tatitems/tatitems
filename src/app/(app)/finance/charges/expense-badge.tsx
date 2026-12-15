import { EXPENSE_STATUS, isExpenseStatus } from "@/lib/expense-types";

export function ExpenseBadge({ status }: { status: string }) {
  const s = isExpenseStatus(status) ? EXPENSE_STATUS[status] : { label: status, tone: "" };
  return <span className={`badge ${s.tone}`}>{s.label}</span>;
}
