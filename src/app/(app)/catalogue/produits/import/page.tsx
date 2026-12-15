import type { Metadata } from "next";
import Link from "next/link";
import { ImportPanel } from "@/components/import-panel";
import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/authz";
import { runImport } from "@/app/(app)/import-actions";

export const metadata: Metadata = { title: "Importer des produits" };

export default async function ImportPage() {
  await requirePermission("products", "create");
  return (
    <>
      <PageHeader
        eyebrow="Catalogue"
        title="Importer des produits"
        description="Création des produits à partir d'un fichier Excel. Une référence déjà au catalogue est ignorée : le produit existant n'est jamais modifié par un import. Les kits se composent ensuite sur leur fiche."
        actions={
          <Link href="/catalogue/produits" className="btn btn-ghost">
            Retour
          </Link>
        }
      />
      <div className="max-w-[1000px]">
        <ImportPanel action={runImport.bind(null, "produits")} templateHref="/api/modeles/produits" confirm="Importer ces produits dans le catalogue ?" />
      </div>
    </>
  );
}
