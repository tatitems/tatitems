import type { Metadata } from "next";
import Link from "next/link";
import { ImportPanel } from "@/components/import-panel";
import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/authz";
import { runImport } from "@/app/(app)/import-actions";

export const metadata: Metadata = { title: "Importer des clients" };

export default async function ImportPage() {
  await requirePermission("crm", "create");
  return (
    <>
      <PageHeader
        eyebrow="CRM"
        title="Importer des clients"
        description="Création des clients à partir d'un fichier Excel. Un client déjà connu (même ICE ou même nom) est ignoré. Aucune donnée de patient."
        actions={
          <Link href="/crm/clients" className="btn btn-ghost">
            Retour
          </Link>
        }
      />
      <div className="max-w-[1000px]">
        <ImportPanel action={runImport.bind(null, "clients")} templateHref="/api/modeles/clients" confirm="Importer ces clients ?" />
      </div>
    </>
  );
}
