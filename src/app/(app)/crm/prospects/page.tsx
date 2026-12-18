import type { Metadata } from "next";
import Link from "next/link";
import { and, count, desc, eq, ilike, or, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { PROSPECT_STATUS, type ProspectStatus } from "@/lib/crm";
import { formatDate } from "@/lib/format";
import { todayMorocco } from "@/lib/lots";

export const metadata: Metadata = { title: "Prospects" };
const PAGE_SIZE = 50;

export default async function ProspectsPage({ searchParams }: PageProps<"/crm/prospects">) {
  const me = await requirePermission("crm", "view");
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const statut = typeof sp.statut === "string" && (sp.statut in PROSPECT_STATUS || sp.statut === "tous") ? sp.statut : "open";
  const page = Math.max(1, Number(sp.page) || 1);
  const where: SQL[] = [];
  if (statut !== "tous") where.push(eq(schema.prospect.status, statut));
  if (q) where.push(or(ilike(schema.prospect.name, `%${q}%`), ilike(schema.prospect.establishment, `%${q}%`), ilike(schema.prospect.phone, `%${q}%`), ilike(schema.prospect.email, `%${q}%`), ilike(schema.prospect.city, `%${q}%`))!);
  const cond = where.length ? and(...where) : undefined;
  const [{ total }] = await db.select({ total: count() }).from(schema.prospect).where(cond);
  const rows = await db.select().from(schema.prospect).where(cond).orderBy(desc(schema.prospect.id)).limit(PAGE_SIZE).offset((page - 1) * PAGE_SIZE);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const today = todayMorocco();
  const link = (p: Record<string, string>) => `/crm/prospects?${new URLSearchParams({ ...(q && { q }), ...(statut !== "open" && { statut }), ...p })}`;
  const tabs: [string, string][] = [...Object.entries(PROSPECT_STATUS).map(([k, v]) => [k, v.label] as [string, string]), ["tous", "Tous"]];
  return (
    <>
      <PageHeader
        eyebrow="CRM"
        title="Prospects"
        description="Personnes et établissements pas encore clients. Un prospect devient client sans ressaisie."
        actions={
          can(me, "crm", "create") && (
            <Link href="/crm/prospects/nouveau" className="btn btn-primary">
              Nouveau prospect
            </Link>
          )
        }
      />
      <nav className="mb-4 flex flex-wrap gap-2">
        {tabs.map(([k, label]) => (
          <Link key={k} href={`/crm/prospects?${new URLSearchParams({ ...(q && { q }), ...(k !== "open" && { statut: k }) })}`} className={`btn ${statut === k ? "btn-primary" : "btn-ghost"}`}>
            {label}
          </Link>
        ))}
      </nav>
      <form className="card mb-6 flex flex-wrap items-end gap-3 p-4">
        {statut !== "open" && <input type="hidden" name="statut" value={statut} />}
        <label className="field min-w-[260px] flex-1">
          <span>Rechercher (nom, établissement, téléphone, email, ville)</span>
          <input className="input" name="q" defaultValue={q} />
        </label>
        <button className="btn">Rechercher</button>
      </form>
      <div className="card overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>Prospect</th>
              <th>Contact</th>
              <th>Source</th>
              <th>Prochaine action</th>
              <th>État</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={5} className="text-text-3">
                  Aucun prospect.
                </td>
              </tr>
            )}
            {rows.map((p) => (
              <tr key={p.id}>
                <td>
                  <Link href={`/crm/prospects/${p.id}`} className="hover:text-accent">
                    {p.establishment || p.name}
                  </Link>
                  {p.establishment && <span className="block text-xs text-text-3">{p.name}</span>}
                </td>
                <td className="text-text-2">
                  {p.phone}
                  {p.email && <span className="block text-xs text-text-3">{p.email}</span>}
                </td>
                <td className="text-text-2">{p.source || "—"}</td>
                <td className={p.status === "open" && p.nextActionDate && p.nextActionDate < today ? "text-err" : "text-text-2"}>
                  {p.nextAction || "—"}
                  {p.nextActionDate && <span className="block text-xs">{formatDate(p.nextActionDate)}</span>}
                </td>
                <td>
                  <span className={`badge ${PROSPECT_STATUS[p.status as ProspectStatus]?.tone ?? ""}`}>{PROSPECT_STATUS[p.status as ProspectStatus]?.label ?? p.status}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="mt-4 flex items-center justify-between text-sm text-text-2">
          <span>
            {total} prospect(s) · page {page} / {pages}
          </span>
          <div className="flex gap-2">
            {page > 1 && (
              <Link href={link({ page: String(page - 1) })} className="btn btn-ghost">
                Précédente
              </Link>
            )}
            {page < pages && (
              <Link href={link({ page: String(page + 1) })} className="btn btn-ghost">
                Suivante
              </Link>
            )}
          </div>
        </div>
      )}
    </>
  );
}
