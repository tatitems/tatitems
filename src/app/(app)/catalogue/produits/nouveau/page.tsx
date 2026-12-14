import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/authz";
import { saveProduct } from "../actions";
import { loadProductOptions, ProductForm } from "../product-form";

export const metadata: Metadata = { title: "Nouveau produit" };

export default async function NewProductPage() {
  const me = await requirePermission("products", "create");
  const options = await loadProductOptions();
  return (
    <>
      <PageHeader
        eyebrow="Produits"
        title="Nouveau produit"
        description="Photos et notices s'ajoutent sur la fiche, une fois le produit créé."
        actions={
          <Link href="/catalogue/produits" className="btn btn-ghost">
            Retour
          </Link>
        }
      />
      <ProductForm action={saveProduct.bind(null, null)} options={options} showCosts={me.permissions.has("special:costs")} submitLabel="Créer le produit" />
    </>
  );
}
