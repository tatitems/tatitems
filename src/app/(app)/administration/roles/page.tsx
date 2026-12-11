import type { Metadata } from "next";
import Link from "next/link";
import { asc, count, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm, Field } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { createRole } from "./actions";

export const metadata: Metadata = { title: "Rôles et permissions" };

export default async function RolesPage() {
  const me = await requirePermission("users", "view");
  const roles = await db
    .select({
      id: schema.role.id,
      name: schema.role.name,
      description: schema.role.description,
      system: schema.role.system,
      users: count(schema.userRole.userId),
    })
    .from(schema.role)
    .leftJoin(schema.userRole, eq(schema.userRole.roleId, schema.role.id))
    .groupBy(schema.role.id)
    .orderBy(asc(schema.role.name));
  const perms = await db.select({ roleId: schema.rolePermission.roleId, n: count() }).from(schema.rolePermission).groupBy(schema.rolePermission.roleId);

  return (
    <>
      <PageHeader
        eyebrow="Administration"
        title="Rôles et permissions"
        description="Chaque rôle donne des droits par module et par action : consulter, créer, modifier, valider, supprimer, exporter. Les droits sont vérifiés par le serveur à chaque opération."
      />
      <div className="card mb-8 overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>Rôle</th>
              <th>Description</th>
              <th>Droits</th>
              <th>Comptes</th>
            </tr>
          </thead>
          <tbody>
            {roles.map((r) => (
              <tr key={r.id}>
                <td>
                  <Link href={`/administration/roles/${r.id}`} className="font-medium hover:text-accent">
                    {r.name}
                  </Link>
                  {r.system && <span className="badge ml-2">Modèle SFD</span>}
                </td>
                <td className="text-text-2">{r.description}</td>
                <td className="text-text-2">{perms.find((p) => p.roleId === r.id)?.n ?? 0}</td>
                <td className="text-text-2">{r.users}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {can(me, "users", "create") && (
        <div className="card max-w-[640px] p-6">
          <h2 className="mb-4 text-lg font-medium">Nouveau rôle</h2>
          <ActionForm action={createRole} submitLabel="Créer et régler les droits">
            <Field name="name" label="Nom du rôle" required />
            <Field name="description" label="Description" />
          </ActionForm>
        </div>
      )}
    </>
  );
}
