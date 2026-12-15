import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/authz";
import { QUOTE_EDITABLE, type QuoteStatus } from "@/lib/quote";
import { thresholdValue } from "@/lib/settings";
import { quoteFormData } from "../../form-data";
import { QuoteForm } from "../../quote-form";

export const metadata: Metadata = { title: "Modifier le devis" };

export default async function EditQuotePage({ params }: PageProps<"/ventes/devis/[id]/modifier">) {
  await requirePermission("sales", "edit");
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const [q] = await db.select().from(schema.quote).where(eq(schema.quote.id, id));
  if (!q) notFound();
  if (!QUOTE_EDITABLE.includes(q.status as QuoteStatus)) redirect(`/ventes/devis/${id}`);
  const lines = await db.select().from(schema.quoteLine).where(eq(schema.quoteLine.quoteId, id)).orderBy(asc(schema.quoteLine.position));
  const data = await quoteFormData();
  return (
    <>
      <PageHeader
        eyebrow="Ventes"
        title={`Modifier ${q.number} v${q.version}`}
        actions={
          <Link href={`/ventes/devis/${id}`} className="btn btn-ghost">
            Retour
          </Link>
        }
      />
      <QuoteForm
        id={id}
        {...data}
        maxDiscountLimit={await thresholdValue("max_discount", 10)}
        initial={{
          customerId: q.customerId,
          quoteDate: q.quoteDate,
          validUntil: q.validUntil,
          paymentTerms: q.paymentTerms,
          deliveryTerms: q.deliveryTerms,
          notes: q.notes,
          lines: lines.map((l, i) => ({ key: `e${i}`, productId: l.productId, quantity: String(Number(l.quantity)), unitPrice: String(Number(l.unitPrice)), discountPct: String(Number(l.discountPct)), taxRate: String(Number(l.taxRate)) })),
        }}
      />
    </>
  );
}
