import Link from "next/link";
import { PageHeader } from "@/components/page-header";

export default function AccessDeniedPage() {
  return (
    <>
      <PageHeader
        eyebrow="Accès refusé"
        title="Vous n'avez pas accès à cette page"
        description="Votre rôle ne donne pas la permission nécessaire. Si vous en avez besoin, demandez à un administrateur."
      />
      <Link href="/" className="btn btn-ghost">
        Retour au tableau de bord
      </Link>
    </>
  );
}
