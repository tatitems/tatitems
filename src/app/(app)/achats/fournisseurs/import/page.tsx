import type { Metadata } from "next";
import Link from "next/link";
import { ImportPanel } from "@/components/import-panel";
import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/authz";
import { runImport } from "@/app/(app)/import-actions";

export const metadata: Metadata = { title: "Importer des fournisseurs" };

export default async function ImportPage() {
  await requirePermission("purchases", "create");
  return (
    <>
      <PageHeader
        eyebrow="Achats"
        title="Importer des fournisseurs"
        description="Création des fournisseurs à partir d'un fichier Excel. Un fournisseur déjà connu (même ICE ou même nom commercial) est ignoré."
        actions={
          <Link href="/achats/fournisseurs" className="btn btn-ghost">
            Retour
          </Link>
        }
      />
      <div className="max-w-[1000px]">
        <ImportPanel action={runImport.bind(null, "fournisseurs")} templateHref="/api/modeles/fournisseurs" confirm="Importer ces fournisseurs ?" />
      </div>
    </>
  );
}
