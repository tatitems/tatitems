import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/authz";
import { todayMorocco } from "@/lib/lots";
import { orderFormData } from "../form-data";
import { OrderForm } from "../order-form";
import { NoCosts } from "../no-costs";

export const metadata: Metadata = { title: "Nouvelle commande fournisseur" };

export default async function NewOrderPage({ searchParams }: PageProps<"/achats/commandes/nouveau">) {
  const me = await requirePermission("purchases", "create");
  if (!me.permissions.has("special:costs")) return <NoCosts />;
  const sp = await searchParams;
  const data = await orderFormData();
  const sup = data.suppliers.find((x) => x.id === sp.fournisseur);
  return (
    <>
      <PageHeader
        eyebrow="Achats"
        title="Nouvelle commande fournisseur"
        description="La commande est créée en brouillon, puis validée : par vous sous le seuil fixé dans Paramètres, par la direction au-delà."
        actions={
          <Link href="/achats/commandes" className="btn btn-ghost">
            Retour
          </Link>
        }
      />
      <OrderForm
        id={null}
        {...data}
        initial={{
          supplierId: sup?.id ?? "",
          orderDate: todayMorocco(),
          expectedDate: "",
          currency: sup?.currency ?? "MAD",
          exchangeRate: sup && sup.currency !== "MAD" ? String(data.rates[sup.currency]?.rate ?? "") : "1",
          shippingCost: "0",
          shippingTaxRate: "0",
          deliveryWarehouse: "PRINC",
          docLanguage: sup?.docLanguage ?? "fr",
          paymentTerms: sup?.paymentTerms ?? "",
          notes: "",
          lines: [],
        }}
      />
    </>
  );
}
