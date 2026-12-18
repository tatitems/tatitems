import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { can, requireUser } from "@/lib/authz";
import { todayMorocco } from "@/lib/lots";
import { isPeriod, PERIODS, periodRange } from "@/lib/period";
import { reportById } from "@/lib/reports";

export const metadata: Metadata = { title: "Rapport" };
const fmt = (x: number) => new Intl.NumberFormat("fr-MA", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(x);

export default async function ReportPage({ params, searchParams }: PageProps<"/rapports/[id]">) {
  const user = await requireUser();
  if (!can(user, "reports")) redirect("/acces-refuse");
  const r = reportById((await params).id);
  if (!r || (r.costs && !user.permissions.has("special:costs"))) notFound();
  const sp = await searchParams;
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const today = todayMorocco();
  const key = str("periode") && isPeriod(str("periode")!) ? (str("periode") as keyof typeof PERIODS) : "month";
  const { from, to } = periodRange(key, today, str("du"), str("au"));
  const t = await r.build({ from, to, today });
  const qs = new URLSearchParams({ periode: key, ...(key === "custom" && { du: from, au: to }) }).toString();
  const sum = t.headers.map((h, i) => (h.money && /^(CA|Total|Valeur|TVA collectée|TVA déductible|Achats|TTC|Payé|Non échu|\d|Plus)/.test(h.label) ? t.rows.reduce((s, row) => s + Number(row[i] ?? 0), 0) : null));
  return (
    <>
      <PageHeader
        eyebrow="Rapports"
        title={r.label}
        description={r.period ? `Du ${from} au ${to}.` : `À la date du ${today}.`}
        actions={
          <>
            <Link href="/rapports" className="btn btn-ghost">
              Retour
            </Link>
            {can(user, "reports", "export") && (
              <a href={`/api/rapports/${r.id}?${qs}`} className="btn btn-primary">
                Exporter en Excel
              </a>
            )}
          </>
        }
      />
      {r.period && (
        <>
          <nav className="mb-2 flex flex-wrap gap-2">
            {(Object.entries(PERIODS) as [keyof typeof PERIODS, string][])
              .filter(([k]) => k !== "custom")
              .map(([k, label]) => (
                <Link key={k} href={`/rapports/${r.id}?periode=${k}`} className={`btn ${key === k ? "btn-primary" : "btn-ghost"}`}>
                  {label}
                </Link>
              ))}
          </nav>
          <form className="mb-4 flex flex-wrap items-end gap-2">
            <input type="hidden" name="periode" value="custom" />
            <label className="field">
              <span>Du</span>
              <input className="input" type="date" name="du" defaultValue={from} />
            </label>
            <label className="field">
              <span>Au</span>
              <input className="input" type="date" name="au" defaultValue={to} />
            </label>
            <button className={`btn ${key === "custom" ? "btn-primary" : "btn-ghost"}`}>Appliquer</button>
          </form>
        </>
      )}
      <div className="card overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              {t.headers.map((h) => (
                <th key={h.label} className={h.money ? "text-right" : ""}>
                  {h.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {t.rows.length === 0 && (
              <tr>
                <td colSpan={t.headers.length} className="text-text-3">
                  Aucune donnée sur la période.
                </td>
              </tr>
            )}
            {t.rows.map((row, i) => (
              <tr key={i}>
                {row.map((c, j) => (
                  <td key={j} className={t.headers[j].money ? "text-right" : ""}>
                    {t.headers[j].money ? fmt(Number(c)) : c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          {t.rows.length > 0 && sum.some((x) => x != null) && (
            <tfoot>
              <tr className="font-medium">
                {sum.map((x, j) => (
                  <td key={j} className={t.headers[j].money ? "text-right" : ""}>
                    {j === 0 ? "Total" : x == null ? "" : fmt(x)}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </>
  );
}
