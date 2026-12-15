import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/authz";
import { saveSupplier } from "../actions";
import { loadCurrencies, SupplierForm } from "../supplier-form";

export const metadata: Metadata = { title: "Nouveau fournisseur" };

export default async function NewSupplierPage() {
  await requirePermission("purchases", "create");
  return (
    <>
      <PageHeader
        eyebrow="Fournisseurs"
        title="Nouveau fournisseur"
        description="Le code (FRS-0001…) est attribué à l'enregistrement. Contrats et certificats s'ajoutent ensuite sur la fiche."
        actions={
          <Link href="/achats/fournisseurs" className="btn btn-ghost">
            Retour
          </Link>
        }
      />
      <SupplierForm action={saveSupplier.bind(null, null)} currencies={await loadCurrencies()} submitLabel="Créer le fournisseur" />
    </>
  );
}
