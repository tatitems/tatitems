import type { Metadata } from "next";
import Link from "next/link";
import { and, asc, count, eq, ilike, or, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { countryName } from "@/lib/countries";

export const metadata: Metadata = { title: "Fournisseurs" };

const PAGE_SIZE = 50;

export default async function SuppliersPage({ searchParams }: PageProps<"/achats/fournisseurs">) {
  const me = await requirePermission("purchases", "view");
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const pays = typeof sp.pays === "string" && /^[A-Z]{2}$/.test(sp.pays) ? sp.pays : "";
  const etat = sp.etat === "inactifs" ? "inactifs" : sp.etat === "tous" ? "tous" : "actifs";
  const page = Math.max(1, Number(sp.page) || 1);

  const where: SQL[] = [];
  if (etat !== "tous") where.push(eq(schema.supplier.active, etat === "actifs"));
  if (pays) where.push(eq(schema.supplier.country, pays));
  if (q) {
    const like = `%${q}%`;
    where.push(
      or(
        ilike(schema.supplier.code, like),
        ilike(schema.supplier.tradeName, like),
        ilike(schema.supplier.legalName, like),
        ilike(schema.supplier.city, like),
        ilike(schema.supplier.contactName, like),
        ilike(schema.supplier.email, like),
        ilike(schema.supplier.ice, like),
      )!,
    );
  }
  const cond = where.length ? and(...where) : undefined;
  const [{ total }] = await db.select({ total: count() }).from(schema.supplier).where(cond);
  const rows = await db
    .select()
    .from(schema.supplier)
    .where(cond)
    .orderBy(asc(schema.supplier.tradeName))
    .limit(PAGE_SIZE)
    .offset((page - 1) * PAGE_SIZE);
  const used = await db.selectDistinct({ c: schema.supplier.country }).from(schema.supplier);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const link = (p: number) =>
    `/achats/fournisseurs?${new URLSearchParams({ ...(q && { q }), ...(pays && { pays }), ...(etat !== "actifs" && { etat }), page: String(p) })}`;

  return (
    <>
      <PageHeader
        eyebrow="Achats"
        title="Fournisseurs"
        description="Fabricants et distributeurs auprès desquels TATI achète. Un fournisseur se désactive mais ne se supprime pas."
        actions={
          can(me, "purchases", "create") && (
            <div className="flex flex-wrap gap-2">
              <Link href="/achats/fournisseurs/import" className="btn btn-ghost">
                Importer
              </Link>
              <Link href="/achats/fournisseurs/nouveau" className="btn btn-primary">
                Nouveau fournisseur
              </Link>
            </div>
          )
        }
      />
      <form className="card mb-6 grid items-end gap-3 p-4 sm:grid-cols-[1fr_220px_160px_auto]">
        <label className="field">
          <span>Rechercher (code, nom, ville, contact, ICE)</span>
          <input className="input" name="q" defaultValue={q} autoFocus />
        </label>
        <label className="field">
          <span>Pays</span>
          <select className="input" name="pays" defaultValue={pays}>
            <option value="">Tous</option>
            {used
              .map((u) => ({ code: u.c, name: countryName(u.c) }))
              .sort((a, b) => a.name.localeCompare(b.name, "fr"))
              .map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name}
                </option>
              ))}
          </select>
        </label>
        <label className="field">
          <span>État</span>
          <select className="input" name="etat" defaultValue={etat}>
            <option value="actifs">Actifs</option>
            <option value="inactifs">Inactifs</option>
            <option value="tous">Tous</option>
          </select>
        </label>
        <button className="btn btn-ghost">Filtrer</button>
      </form>

      <div className="card overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>Code</th>
              <th>Fournisseur</th>
              <th>Pays</th>
              <th>Contact</th>
              <th>Devise</th>
              <th>Délai livraison</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="text-text-3">
                  {q || pays ? "Aucun fournisseur ne correspond." : "Aucun fournisseur pour l'instant."}
                </td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.id} className={r.active ? "" : "opacity-60"}>
                <td className="whitespace-nowrap font-mono text-sm">
                  <Link href={`/achats/fournisseurs/${r.id}`} className="hover:text-accent">
                    {r.code}
                  </Link>
                </td>
                <td>
                  <Link href={`/achats/fournisseurs/${r.id}`} className="hover:text-accent">
                    {r.tradeName}
                  </Link>
                  {r.legalName && r.legalName !== r.tradeName && <span className="block text-xs text-text-3">{r.legalName}</span>}
                  {!r.active && <span className="badge ml-2">Inactif</span>}
                </td>
                <td className="text-text-2">
                  {countryName(r.country)}
                  {r.city && <span className="block text-xs text-text-3">{r.city}</span>}
                </td>
                <td className="text-text-2">
                  {r.contactName || "—"}
                  {(r.contactEmail || r.email) && <span className="block text-xs text-text-3">{r.contactEmail || r.email}</span>}
                </td>
                <td className="text-text-2">{r.currency}</td>
                <td className="text-text-2">{r.leadTimeDays != null ? `${r.leadTimeDays} j` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-4 flex items-center justify-between text-sm text-text-2">
        <span>
          {total} fournisseur(s) · page {page} / {pages}
        </span>
        <span className="flex gap-2">
          {page > 1 && (
            <Link className="btn btn-ghost btn-sm" href={link(page - 1)}>
              Précédente
            </Link>
          )}
          {page < pages && (
            <Link className="btn btn-ghost btn-sm" href={link(page + 1)}>
              Suivante
            </Link>
          )}
        </span>
      </div>
    </>
  );
}
