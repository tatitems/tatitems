import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/authz";
import { todayMorocco } from "@/lib/lots";
import { addDays, QUOTE_VALIDITY_DAYS } from "@/lib/quote";
import { thresholdValue } from "@/lib/settings";
import { quoteFormData } from "../form-data";
import { QuoteForm } from "../quote-form";

export const metadata: Metadata = { title: "Nouveau devis" };

export default async function NewQuotePage({ searchParams }: PageProps<"/ventes/devis/nouveau">) {
  await requirePermission("sales", "create");
  const sp = await searchParams;
  const data = await quoteFormData();
  const c = data.customers.find((x) => x.id === sp.client);
  const today = todayMorocco();
  return (
    <>
      <PageHeader
        eyebrow="Ventes"
        title="Nouveau devis"
        description="Le prix de base du catalogue et la remise du client sont proposés. Une remise au-delà du maximum fixé dans Paramètres doit être validée par la direction."
        actions={
          <Link href="/ventes/devis" className="btn btn-ghost">
            Retour
          </Link>
        }
      />
      <QuoteForm
        id={null}
        {...data}
        maxDiscountLimit={await thresholdValue("max_discount", 10)}
        initial={{ customerId: c?.id ?? "", quoteDate: today, validUntil: addDays(today, QUOTE_VALIDITY_DAYS), paymentTerms: c?.paymentTerms ?? "", deliveryTerms: "", notes: "", lines: [] }}
      />
    </>
  );
}
