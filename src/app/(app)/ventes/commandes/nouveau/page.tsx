import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/authz";
import { todayMorocco } from "@/lib/lots";
import { thresholdValue } from "@/lib/settings";
import { quoteFormData } from "../../devis/form-data";
import { QuoteForm } from "../../devis/quote-form";

export const metadata: Metadata = { title: "Nouvelle commande client" };

export default async function NewOrderPage({ searchParams }: PageProps<"/ventes/commandes/nouveau">) {
  await requirePermission("sales", "create");
  const sp = await searchParams;
  const data = await quoteFormData();
  const c = data.customers.find((x) => x.id === sp.client);
  return (
    <>
      <PageHeader
        eyebrow="Ventes"
        title="Nouvelle commande client"
        description="Le plus souvent, une commande naît d'un devis validé. La confirmation réserve le stock ; seule la livraison le sort."
        actions={
          <Link href="/ventes/commandes" className="btn btn-ghost">
            Retour
          </Link>
        }
      />
      <QuoteForm
        mode="order"
        id={null}
        {...data}
        maxDiscountLimit={await thresholdValue("max_discount", 10)}
        initial={{ customerId: c?.id ?? "", quoteDate: todayMorocco(), validUntil: "", paymentTerms: c?.paymentTerms ?? "", deliveryTerms: "", notes: "", lines: [], kind: sp.type === "custom" ? "custom" : "standard", caseRef: "", depositPct: "30" }}
      />
    </>
  );
}
