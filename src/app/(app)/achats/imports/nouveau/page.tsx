import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/authz";
import { NoCosts } from "../../commandes/no-costs";
import { createImportFile } from "../actions";
import { HeadFields } from "../head-fields";

export const metadata: Metadata = { title: "Nouveau dossier d'import" };

export default async function NewImportFilePage() {
  const me = await requirePermission("purchases", "create");
  if (!me.permissions.has("special:costs")) return <NoCosts />;
  return (
    <>
      <PageHeader
        eyebrow="Achats"
        title="Nouveau dossier d'import"
        description="Ensuite : rattachez les commandes, puis saisissez les factures de transport, assurance, douane et transit."
        actions={
          <Link href="/achats/imports" className="btn btn-ghost">
            Retour
          </Link>
        }
      />
      <ActionForm action={createImportFile} submitLabel="Créer le dossier" className="card grid max-w-[900px] gap-4 p-6 sm:grid-cols-2">
        <HeadFields />
      </ActionForm>
    </>
  );
}
