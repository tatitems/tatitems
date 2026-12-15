import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm, CheckField, Field } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { formatDateTime } from "@/lib/format";
import { formatMad } from "@/lib/pricing";
import { fmtQty, typeLabel } from "@/lib/stock-types";
import { approveMovement, receiveMovement, rejectMovement, reverseMovementAction } from "../../actions";
import { StatusBadge } from "../../status-badge";

export const metadata: Metadata = { title: "Mouvement de stock" };

export default async function MovementPage({ params }: PageProps<"/stock/mouvements/[id]">) {
  const me = await requirePermission("stock", "view");
  const { id: raw } = await params;
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id <= 0) notFound();
  const [m] = await db.select().from(schema.stockMovement).where(eq(schema.stockMovement.id, id));
  if (!m) notFound();
  const [p] = await db.select().from(schema.product).where(eq(schema.product.id, m.productId));
  const [lot] = m.lotId ? await db.select().from(schema.stockLot).where(eq(schema.stockLot.id, m.lotId)) : [];
  const wh = new Map((await db.select().from(schema.warehouse)).map((w) => [w.code, w.name]));
  const link = async (mid: number | null) =>
    mid ? (await db.select({ id: schema.stockMovement.id, number: schema.stockMovement.number }).from(schema.stockMovement).where(eq(schema.stockMovement.id, mid)))[0] : undefined;
  const reversalOf = await link(m.reversalOf);
  const reversedBy = await link(m.reversedBy);
  const showCosts = me.permissions.has("special:costs");
  const validator = can(me, "stock", "validate");
  const place = (w: string | null, loc: string) => (w ? `${wh.get(w) ?? w}${loc ? ` · ${loc}` : ""}` : "—");

  const rows: [string, React.ReactNode][] = [
    ["Type", typeLabel(m.type)],
    ["Statut", <StatusBadge key="s" status={m.status} />],
    ["Date", formatDateTime(m.at)],
    [
      "Produit",
      <Link key="p" href={`/stock/produit/${p.id}`} className="hover:text-accent">
        {p.reference} – {p.designation}
      </Link>,
    ],
    ["Quantité", `${fmtQty(m.quantity)} ${p.unitCode}`],
    ...(lot ? ([[lot.kind === "serial" ? "Numéro de série" : "Lot", `${lot.number}${lot.expiryDate ? ` · expire le ${lot.expiryDate}` : ""}`]] as [string, string][]) : []),
    ["De", place(m.fromWarehouse, m.fromLocation)],
    ["Vers", place(m.toWarehouse, m.toLocation)],
    ...(showCosts ? ([["Coût unitaire", formatMad(m.unitCost)]] as [string, string][]) : []),
    ["Motif", m.reason || "—"],
    ["Document associé", m.docRef || "—"],
    ["Commentaire", m.comment ? <span className="whitespace-pre-line">{m.comment}</span> : "—"],
    ["Saisi par", m.createdByName],
    ...(m.approvedByName ? ([[m.status === "rejected" ? "Refusé par" : "Validé par", `${m.approvedByName} · ${formatDateTime(m.approvedAt!)}`]] as [string, string][]) : []),
    ...(m.type === "transfer_wh" && m.receivedAt ? ([["Reçu le", formatDateTime(m.receivedAt)]] as [string, string][]) : []),
    ...(m.allowNegative ? ([["Stock négatif", "autorisé pour ce mouvement"]] as [string, string][]) : []),
  ];

  return (
    <>
      <PageHeader
        eyebrow="Mouvement de stock"
        title={m.number}
        description={
          <>
            {typeLabel(m.type)} · {fmtQty(m.quantity)} × {p.reference}
          </>
        }
        actions={
          <Link href="/stock/mouvements" className="btn btn-ghost">
            Retour
          </Link>
        }
      />
      <div className="grid gap-6 xl:grid-cols-[1fr_360px]">
        <section className="card p-6">
          <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[180px_1fr]">
            {rows.map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-text-3">{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          {reversalOf && (
            <p className="mt-4 text-sm">
              Annule le mouvement{" "}
              <Link href={`/stock/mouvements/${reversalOf.id}`} className="font-mono text-accent">
                {reversalOf.number}
              </Link>
              .
            </p>
          )}
          {reversedBy && (
            <p className="mt-4 text-sm">
              Annulé par le contre-mouvement{" "}
              <Link href={`/stock/mouvements/${reversedBy.id}`} className="font-mono text-accent">
                {reversedBy.number}
              </Link>
              .
            </p>
          )}
        </section>

        <aside className="flex flex-col gap-6">
          {m.status === "pending" && validator && (
            <section className="card p-5">
              <h2 className="mb-1 font-medium">Validation</h2>
              <p className="mb-3 text-xs text-text-3">Le stock ne change qu&apos;après validation.</p>
              <ActionForm action={approveMovement.bind(null, m.id)} submitLabel="Valider le mouvement" confirm="Valider ce mouvement ? Le stock sera mis à jour.">
                {null}
              </ActionForm>
              <div className="mt-4 border-t border-line pt-4">
                <ActionForm action={rejectMovement.bind(null, m.id)} submitLabel="Refuser">
                  <Field name="why" label="Raison du refus" required />
                </ActionForm>
              </div>
            </section>
          )}
          {m.status === "pending" && !validator && (
            <section className="card p-5 text-sm text-text-2">En attente de validation par un responsable stock ou la direction.</section>
          )}

          {m.status === "in_transit" && can(me, "stock", "edit") && (
            <section className="card p-5">
              <h2 className="mb-1 font-medium">Réception du transfert</h2>
              <p className="mb-3 text-xs text-text-3">À confirmer quand la marchandise arrive à {wh.get(m.toWarehouse ?? "")}.</p>
              <ActionForm action={receiveMovement.bind(null, m.id)} submitLabel="Confirmer la réception">
                {null}
              </ActionForm>
            </section>
          )}

          {m.status === "validated" && !m.reversedBy && m.type !== "reversal" && validator && (
            <section className="card p-5">
              <h2 className="mb-1 font-medium">Annuler par un contre-mouvement</h2>
              <p className="mb-3 text-xs text-text-3">Crée un mouvement inverse, au même coût. L&apos;original reste dans l&apos;historique.</p>
              <ActionForm action={reverseMovementAction.bind(null, m.id)} submitLabel="Créer le contre-mouvement" confirm="Créer un contre-mouvement qui annule celui-ci ?">
                <Field name="why" label="Motif" required />
                {me.permissions.has("special:negative_stock") && <CheckField name="allowNegative" label="Autoriser un stock négatif" />}
              </ActionForm>
            </section>
          )}
        </aside>
      </div>
    </>
  );
}
