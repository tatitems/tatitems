import type { Metadata } from "next";
import Link from "next/link";
import { and, asc, count, eq, ilike, or, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";

export const metadata: Metadata = { title: "Clients" };
const PAGE_SIZE = 50;

export default async function CustomersPage({ searchParams }: PageProps<"/crm/clients">) {
  const me = await requirePermission("crm", "view");
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const cat = typeof sp.categorie === "string" && /^\d+$/.test(sp.categorie) ? sp.categorie : "";
  const etat = sp.etat === "inactifs" ? "inactifs" : sp.etat === "tous" ? "tous" : "actifs";
  const page = Math.max(1, Number(sp.page) || 1);
  const where: SQL[] = [];
  if (etat !== "tous") where.push(eq(schema.customer.active, etat === "actifs"));
  if (cat) where.push(eq(schema.customer.categoryId, Number(cat)));
  if (q) {
    const like = `%${q}%`;
    where.push(or(ilike(schema.customer.code, like), ilike(schema.customer.name, like), ilike(schema.customer.city, like), ilike(schema.customer.contactName, like), ilike(schema.customer.email, like), ilike(schema.customer.phone, like), ilike(schema.customer.ice, like))!);
  }
  const cond = where.length ? and(...where) : undefined;
  const [{ total }] = await db.select({ total: count() }).from(schema.customer).where(cond);
  const rows = await db
    .select({ c: schema.customer, category: schema.customerCategory.name, rep: schema.user.name })
    .from(schema.customer)
    .leftJoin(schema.customerCategory, eq(schema.customerCategory.id, schema.customer.categoryId))
    .leftJoin(schema.user, eq(schema.user.id, schema.customer.salesRepId))
    .where(cond)
    .orderBy(asc(schema.customer.name))
    .limit(PAGE_SIZE)
    .offset((page - 1) * PAGE_SIZE);
  const categories = await db.select().from(schema.customerCategory).orderBy(asc(schema.customerCategory.name));
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const link = (p: number) => `/crm/clients?${new URLSearchParams({ ...(q && { q }), ...(cat && { categorie: cat }), ...(etat !== "actifs" && { etat }), page: String(p) })}`;

  return (
    <>
      <PageHeader
        eyebrow="CRM"
        title="Clients"
        description="Cabinets, cliniques, hôpitaux, distributeurs… Un client se désactive mais ne se supprime pas."
        actions={
          <div className="flex flex-wrap gap-2">
            <Link href="/crm/clients/categories" className="btn btn-ghost">
              Catégories et remises
            </Link>
            {can(me, "crm", "create") && (
              <>
                <Link href="/crm/clients/import" className="btn btn-ghost">
                  Importer
                </Link>
                <Link href="/crm/clients/nouveau" className="btn btn-primary">
                  Nouveau client
                </Link>
              </>
            )}
          </div>
        }
      />
      <form className="card mb-6 grid items-end gap-3 p-4 sm:grid-cols-[1fr_240px_160px_auto]">
        <label className="field">
          <span>Rechercher (code, nom, ville, contact, téléphone, ICE)</span>
          <input className="input" name="q" defaultValue={q} autoFocus />
        </label>
        <label className="field">
          <span>Catégorie</span>
          <select className="input" name="categorie" defaultValue={cat}>
            <option value="">Toutes</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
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
              <th>Client</th>
              <th>Catégorie</th>
              <th>Ville</th>
              <th>Contact</th>
              <th>Commercial</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="text-text-3">
                  {q || cat ? "Aucun client ne correspond." : "Aucun client pour l'instant."}
                </td>
              </tr>
            )}
            {rows.map(({ c, category, rep }) => (
              <tr key={c.id}>
                <td className="font-mono text-sm">
                  <Link href={`/crm/clients/${c.id}`} className="hover:text-accent">
                    {c.code}
                  </Link>
                </td>
                <td>
                  {c.name}
                  {!c.active && <span className="badge ml-2">Inactif</span>}
                </td>
                <td className="text-text-2">{category ?? "—"}</td>
                <td className="text-text-2">{c.city || "—"}</td>
                <td className="text-text-2">
                  {c.contactName || "—"}
                  {c.phone && <span className="block text-xs">{c.phone}</span>}
                </td>
                <td className="text-text-2">{rep ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <nav className="mt-4 flex items-center justify-between text-sm">
          {page > 1 ? <Link href={link(page - 1)} className="btn btn-ghost">Précédent</Link> : <span />}
          <span className="text-text-2">
            Page {page} / {pages} · {total} clients
          </span>
          {page < pages ? <Link href={link(page + 1)} className="btn btn-ghost">Suivant</Link> : <span />}
        </nav>
      )}
    </>
  );
}
