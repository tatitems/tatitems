import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { requireUser } from "@/lib/authz";
import { ChangePasswordForm } from "./change-password";

export const metadata: Metadata = { title: "Mon compte" };

export default async function AccountPage() {
  const me = await requireUser();
  return (
    <>
      <PageHeader
        eyebrow="Mon compte"
        title={me.name}
        description={`${me.email} · ${me.roles.map((r) => r.name).join(", ") || "Aucun rôle"} · Double authentification activée`}
      />
      <div className="card max-w-[520px] p-6">
        <h2 className="mb-4 text-lg font-medium">Changer de mot de passe</h2>
        <ChangePasswordForm />
      </div>
    </>
  );
}
