import type { Metadata } from "next";
import Link from "next/link";
import { ImportPanel } from "@/components/import-panel";
import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/authz";
import { runImport } from "@/app/(app)/import-actions";

export const metadata: Metadata = { title: "Reprise du stock initial" };

export default async function ImportPage() {
  await requirePermission("stock", "validate");
  return (
    <>
      <PageHeader
        eyebrow="Stock"
        title="Reprise du stock initial"
        description="Stock de départ par dépôt et par lot, avant la mise en service. Chaque ligne devient un mouvement « Entrée initiale » numéroté. Une ligne déjà reprise est ignorée, pour qu'un second import ne double pas le stock."
        actions={
          <Link href="/stock" className="btn btn-ghost">
            Retour
          </Link>
        }
      />
      <div className="max-w-[1000px]">
        <ImportPanel action={runImport.bind(null, "stock")} templateHref="/api/modeles/stock" confirm="Enregistrer ce stock initial ? Chaque ligne deviendra un mouvement d'entrée initiale." />
      </div>
    </>
  );
}
