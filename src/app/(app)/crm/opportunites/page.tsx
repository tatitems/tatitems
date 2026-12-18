import type { Metadata } from "next";
import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/authz";
import { STAGE_ORDER, STAGES, weighted } from "@/lib/crm";
import { formatDate } from "@/lib/format";
import { formatMad } from "@/lib/pricing";

export const metadata: Metadata = { title: "Opportunités" };

export default async function PipelinePage({ searchParams }: PageProps<"/crm/opportunites">) {
  await requirePermission("crm", "view");
  const sp = await searchParams;
  const closed = sp.clos === "1";
  const rows = await db
    .select({ o: schema.opportunity, prospect: schema.prospect.establishment, prospectName: schema.prospect.name, customer: schema.customer.name })
    .from(schema.opportunity)
    .leftJoin(schema.prospect, eq(schema.prospect.id, schema.opportunity.prospectId))
    .leftJoin(schema.customer, eq(schema.customer.id, schema.opportunity.customerId))
    .orderBy(desc(schema.opportunity.id));
  const stages = STAGE_ORDER.filter((s) => closed || (s !== "won" && s !== "lost"));
  const open = rows.filter(({ o }) => o.stage !== "won" && o.stage !== "lost");
  const pipeline = open.reduce((a, { o }) => a + Number(o.amount), 0);
  const pondere = open.reduce((a, { o }) => a + weighted(Number(o.amount), o.probability), 0);
  return (
    <>
      <PageHeader
        eyebrow="CRM"
        title="Opportunités"
        description={`${open.length} en cours · ${formatMad(pipeline)} · pondéré ${formatMad(pondere)}. Créez une opportunité depuis la fiche d'un prospect ou d'un client.`}
        actions={
          <Link href={closed ? "/crm/opportunites" : "/crm/opportunites?clos=1"} className="btn btn-ghost">
            {closed ? "Masquer gagnées et perdues" : "Voir gagnées et perdues"}
          </Link>
        }
      />
      <div className="grid gap-4 overflow-x-auto pb-2" style={{ gridTemplateColumns: `repeat(${stages.length}, minmax(220px, 1fr))` }}>
        {stages.map((st) => {
          const col = rows.filter(({ o }) => o.stage === st);
          return (
            <section key={st} className="flex flex-col gap-3">
              <h2 className="text-sm font-medium">
                {STAGES[st].label} <span className="text-text-3">({col.length})</span>
                <span className="block text-xs font-normal text-text-3">{formatMad(col.reduce((a, { o }) => a + Number(o.amount), 0))}</span>
              </h2>
              {col.map(({ o, prospect, prospectName, customer }) => (
                <Link key={o.id} href={`/crm/opportunites/${o.id}`} className="card block p-3 text-sm hover:border-accent">
                  <span className="block font-medium">{o.title}</span>
                  <span className="block text-xs text-text-3">{customer ?? (prospect || prospectName)}</span>
                  <span className="mt-1 block">{formatMad(o.amount)}</span>
                  <span className="block text-xs text-text-3">
                    {o.probability} %{o.expectedClose ? ` · ${formatDate(o.expectedClose)}` : ""}
                  </span>
                </Link>
              ))}
            </section>
          );
        })}
      </div>
    </>
  );
}
