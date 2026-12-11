import type { Metadata } from "next";
import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { formatDate } from "@/lib/format";

export const metadata: Metadata = { title: "Utilisateurs" };

export default async function UsersPage() {
  const me = await requirePermission("users", "view");
  const users = await db
    .select({
      id: schema.user.id,
      name: schema.user.name,
      email: schema.user.email,
      active: schema.user.active,
      twoFactorEnabled: schema.user.twoFactorEnabled,
      createdAt: schema.user.createdAt,
    })
    .from(schema.user)
    .orderBy(asc(schema.user.name));
  const links = await db
    .select({ userId: schema.userRole.userId, name: schema.role.name })
    .from(schema.userRole)
    .innerJoin(schema.role, eq(schema.role.id, schema.userRole.roleId));
  const rolesOf = (id: string) => links.filter((l) => l.userId === id).map((l) => l.name);

  return (
    <>
      <PageHeader
        eyebrow="Administration"
        title="Utilisateurs"
        description="Un compte n'est jamais supprimé, il est désactivé : l'historique de ses opérations reste lisible."
        actions={
          can(me, "users", "create") && (
            <Link href="/administration/utilisateurs/nouveau" className="btn btn-primary">
              Nouveau compte
            </Link>
          )
        }
      />
      <div className="card overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>Nom</th>
              <th>Email</th>
              <th>Rôles</th>
              <th>Double authentification</th>
              <th>État</th>
              <th>Créé le</th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id}>
                <td>
                  <Link href={`/administration/utilisateurs/${u.id}`} className="font-medium hover:text-accent">
                    {u.name}
                  </Link>
                  {u.id === me.id && <span className="ml-2 text-xs text-text-3">(vous)</span>}
                </td>
                <td className="text-text-2">{u.email}</td>
                <td className="text-text-2">{rolesOf(u.id).join(", ") || "—"}</td>
                <td>{u.twoFactorEnabled ? <span className="badge badge-ok">Activée</span> : <span className="badge">À activer</span>}</td>
                <td>{u.active ? <span className="badge badge-accent">Actif</span> : <span className="badge badge-err">Désactivé</span>}</td>
                <td className="text-text-2">{formatDate(u.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
