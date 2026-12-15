import { PageHeader } from "@/components/page-header";

/** Les commandes portent des prix d'achat : sans le droit « coûts », on n'en prépare pas. */
export function NoCosts() {
  return (
    <>
      <PageHeader eyebrow="Achats" title="Accès limité" />
      <p className="card max-w-[640px] p-6 text-sm text-text-2">
        Préparer ou modifier une commande fournisseur demande aussi le droit de voir les coûts (prix d&apos;achat). Demandez-le à l&apos;administrateur.
      </p>
    </>
  );
}
