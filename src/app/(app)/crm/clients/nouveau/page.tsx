import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/authz";
import { saveCustomer } from "../actions";
import { CustomerForm, loadCustomerLists } from "../customer-form";

export const metadata: Metadata = { title: "Nouveau client" };

export default async function NewCustomerPage() {
  await requirePermission("crm", "create");
  return (
    <>
      <PageHeader
        eyebrow="CRM"
        title="Nouveau client"
        description="Le code (CLI-0001…) est attribué à l'enregistrement. Ne saisissez aucune donnée de patient."
        actions={
          <Link href="/crm/clients" className="btn btn-ghost">
            Retour
          </Link>
        }
      />
      <CustomerForm action={saveCustomer.bind(null, null)} lists={await loadCustomerLists()} submitLabel="Créer le client" />
    </>
  );
}
