import type { Metadata } from "next";
import Link from "next/link";
import { asc } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm, Field } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/authz";
import { createUser } from "../actions";
import { RoleCheckboxes } from "../role-checkboxes";

export const metadata: Metadata = { title: "Nouveau compte" };

export default async function NewUserPage() {
  await requirePermission("users", "create");
  const roles = await db.select().from(schema.role).orderBy(asc(schema.role.name));
  return (
    <>
      <PageHeader
        eyebrow="Utilisateurs"
        title="Nouveau compte"
        description="Un mot de passe provisoire est généré. À sa première connexion, la personne active la double authentification sur son téléphone."
        actions={
          <Link href="/administration/utilisateurs" className="btn btn-ghost">
            Retour
          </Link>
        }
      />
      <div className="card max-w-[760px] p-6">
        <ActionForm action={createUser} resetOnSuccess submitLabel="Créer le compte">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field name="name" label="Nom complet" required autoComplete="off" />
            <Field name="email" label="Email professionnel" type="email" required autoComplete="off" />
          </div>
          <RoleCheckboxes roles={roles} />
        </ActionForm>
      </div>
    </>
  );
}
