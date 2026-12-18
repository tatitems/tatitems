import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/authz";
import { ProspectForm } from "../prospect-form";

export const metadata: Metadata = { title: "Nouveau prospect" };

export default async function NewProspectPage() {
  await requirePermission("crm", "create");
  return (
    <>
      <PageHeader
        eyebrow="CRM"
        title="Nouveau prospect"
        description="Le système signale un prospect ou un client qui a le même téléphone ou le même email."
        actions={
          <Link href="/crm/prospects" className="btn btn-ghost">
            Retour
          </Link>
        }
      />
      <ProspectForm />
    </>
  );
}
