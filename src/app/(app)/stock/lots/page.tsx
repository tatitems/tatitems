import type { Metadata } from "next";
import Link from "next/link";
import { and, asc, eq, ilike, lte, or, sql, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/authz";
import { lotState, todayMorocco } from "@/lib/lots";
import { expiryAlertDays } from "@/lib/settings";
import { fmtQty } from "@/lib/stock-types";
import { ExpiryText, LotBadge } from "./lot-badge";

export const metadata: Metadata = { title: "Lots et séries" };

const PAGE_SIZE = 50;
const VUES = { stock: "En stock", bientot: "Expirent bientôt", expires: "Expirés (encore en stock)", bloques: "Bloqués", tous: "Tous les lots" } as const;
type Vue = keyof typeof VUES;

export default async function LotsPage({ searchParams }: PageProps<"/stock/lots">) {
  await requirePermission("stock", "view");
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const vue: Vue = typeof sp.vue === "string" && sp.vue in VUES ? (sp.vue as Vue) : "stock";
  const page = Math.max(1, Number(sp.page) || 1);
  const today = todayMorocco();
  const alertDays = await expiryAlertDays();
  const limit = new Date(Date.parse(`${today}T00:00:00Z`) + alertDays * 86400000).toISOString().slice(0, 10);

  const L = schema.stockLot;
  const B = schema.stockBalance;
  const W = schema.warehouse;
  const sale = sql<string>`coalesce(sum(${B.qty}) filter (where not ${W.quarantine}), 0)`;
  const quar = sql<string>`coalesce(sum(${B.qty}) filter (where ${W.quarantine}), 0)`;

  const where: SQL[] = [];
  if (q) {
    const like = `%${q}%`;
    where.push(or(ilike(L.number, like), ilike(schema.product.reference, like), ilike(schema.product.designation, like))!);
  }
  if (vue === "bientot") where.push(sql`${L.expiryDate} > ${today}`, lte(L.expiryDate, limit), eq(L.blocked, false));
  if (vue === "expires") where.push(lte(L.expiryDate, today));
  if (vue === "bloques") where.push(eq(L.blocked, true));
  const inStock = sql`(${sale} <> 0 or ${quar} <> 0)`;

  const all = await db
    .select({
      id: L.id,
      number: L.number,
      kind: L.kind,
      expiryDate: L.expiryDate,
      receivedDate: L.receivedDate,
      blocked: L.blocked,
      productId: schema.product.id,
      ref: schema.product.reference,
      designation: schema.product.designation,
      supplier: schema.supplier.tradeName,
      sale,
      quar,
    })
    .from(L)
    .innerJoin(schema.product, eq(schema.product.id, L.productId))
    .leftJoin(schema.supplier, eq(schema.supplier.id, L.supplierId))
    .leftJoin(B, eq(B.lotId, L.id))
    .leftJoin(W, eq(W.code, B.warehouse))
    .where(where.length ? and(...where) : undefined)
    .groupBy(L.id, schema.product.id, schema.supplier.id)
    .having(vue === "tous" || vue === "bloques" ? undefined : inStock)
    .orderBy(sql`${L.expiryDate} asc nulls last`, asc(schema.product.reference), asc(L.number));

  const total = all.length;
  const rows = all.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const link = (p: number) => `/stock/lots?${new URLSearchParams({ ...(q && { q }), ...(vue !== "stock" && { vue }), page: String(p) })}`;

  return (
    <>
      <PageHeader
        eyebrow="Stock"
        title="Lots et numéros de série"
        description={`Recherchez un numéro de lot ou de série pour retrouver son stock et tout son parcours. Alerte d'expiration : ${alertDays} jours avant la date (réglable dans Paramètres).`}
      />
      <nav className="mb-4 flex flex-wrap gap-2">
        {(Object.keys(VUES) as Vue[]).map((v) => (
          <Link
            key={v}
            href={`/stock/lots?${new URLSearchParams({ ...(q && { q }), ...(v !== "stock" && { vue: v }) })}`}
            className={`btn btn-sm ${v === vue ? "btn-primary" : "btn-ghost"}`}
          >
            {VUES[v]}
          </Link>
        ))}
      </nav>
      <form className="card mb-6 grid items-end gap-3 p-4 sm:grid-cols-[1fr_auto]">
        {vue !== "stock" && <input type="hidden" name="vue" value={vue} />}
        <label className="field">
          <span>N° de lot ou de série, référence ou nom du produit</span>
          <input className="input" name="q" defaultValue={q} autoFocus />
        </label>
        <button className="btn btn-ghost">Rechercher</button>
      </form>

      <div className="card overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>Lot / série</th>
              <th>Produit</th>
              <th>Expiration</th>
              <th>État</th>
              <th className="text-right">En stock</th>
              <th className="text-right">Quarantaine</th>
              <th>Fournisseur</th>
              <th>Reçu le</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={8} className="text-text-3">
                  {q ? "Aucun lot ne correspond." : "Aucun lot dans cette vue."}
                </td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="whitespace-nowrap font-mono text-sm">
                  <Link href={`/stock/lots/${r.id}`} className="hover:text-accent">
                    {r.number}
                  </Link>
                  <span className="block font-sans text-xs text-text-3">{r.kind === "serial" ? "N° de série" : "Lot"}</span>
                </td>
                <td>
                  <Link href={`/stock/produit/${r.productId}`} className="hover:text-accent">
                    {r.ref}
                  </Link>
                  <span className="block text-xs text-text-3">{r.designation}</span>
                </td>
                <td className="whitespace-nowrap">
                  <ExpiryText expiry={r.expiryDate} today={today} />
                </td>
                <td>
                  <LotBadge state={lotState(r, today, alertDays)} />
                </td>
                <td className="text-right">{fmtQty(r.sale)}</td>
                <td className="text-right text-text-2">{Number(r.quar) ? fmtQty(r.quar) : "—"}</td>
                <td className="text-text-2">{r.supplier ?? "—"}</td>
                <td className="whitespace-nowrap text-text-2">{r.receivedDate ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-4 flex items-center justify-between text-sm text-text-2">
        <span>
          {total} lot(s) · page {page} / {pages}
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
