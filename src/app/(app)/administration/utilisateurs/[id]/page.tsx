import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm, Field } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { formatDateTime } from "@/lib/format";
import { resetPassword, resetTwoFactor, setUserActive, updateUser } from "../actions";
import { RoleCheckboxes } from "../role-checkboxes";

export const metadata: Metadata = { title: "Compte utilisateur" };

export default async function UserPage({ params }: PageProps<"/administration/utilisateurs/[id]">) {
  const { id } = await params;
  const me = await requirePermission("users", "view");
  const [u] = await db.select().from(schema.user).where(eq(schema.user.id, id));
  if (!u) notFound();

  const roles = await db.select().from(schema.role).orderBy(asc(schema.role.name));
  const userRoles = (await db.select({ r: schema.userRole.roleId }).from(schema.userRole).where(eq(schema.userRole.userId, id))).map((x) => x.r);
  const [lastSession] = await db
    .select({ at: schema.session.createdAt })
    .from(schema.session)
    .where(eq(schema.session.userId, id))
    .orderBy(desc(schema.session.createdAt))
    .limit(1);
  const history = await db
    .select()
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.entity, "user"), eq(schema.auditLog.entityId, id)))
    .orderBy(desc(schema.auditLog.at))
    .limit(10);
  const editable = can(me, "users", "edit");

  return (
    <>
      <PageHeader
        eyebrow="Utilisateurs"
        title={u.name}
        description={
          <>
            {u.email} · {u.active ? "Actif" : "Désactivé"} · Double authentification {u.twoFactorEnabled ? "activée" : "à activer"} · Dernière
            connexion ouverte : {formatDateTime(lastSession?.at)}
          </>
        }
        actions={
          <Link href="/administration/utilisateurs" className="btn btn-ghost">
            Retour
          </Link>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="card p-6">
          <h2 className="mb-4 text-lg font-medium">Identité et rôles</h2>
          {editable ? (
            <ActionForm action={updateUser.bind(null, id)}>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field name="name" label="Nom complet" defaultValue={u.name} required />
                <Field name="email" label="Email professionnel" type="email" defaultValue={u.email} required />
              </div>
              <RoleCheckboxes roles={roles} checked={userRoles} />
            </ActionForm>
          ) : (
            <p className="text-sm text-text-2">Rôles : {roles.filter((r) => userRoles.includes(r.id)).map((r) => r.name).join(", ")}</p>
          )}
        </div>

        {editable && (
          <div className="flex flex-col gap-4">
            <div className="card p-5">
              <h2 className="mb-1 font-medium">Mot de passe</h2>
              <p className="mb-3 text-xs text-text-3">Génère un mot de passe provisoire et ferme les sessions ouvertes.</p>
              <ActionForm action={resetPassword.bind(null, id)} submitLabel="Réinitialiser" confirm="Réinitialiser le mot de passe de ce compte ?">
                {null}
              </ActionForm>
            </div>
            <div className="card p-5">
              <h2 className="mb-1 font-medium">Double authentification</h2>
              <p className="mb-3 text-xs text-text-3">En cas de téléphone perdu : la personne la réactivera à sa prochaine connexion.</p>
              <ActionForm action={resetTwoFactor.bind(null, id)} submitLabel="Réinitialiser" confirm="Réinitialiser la double authentification de ce compte ?">
                {null}
              </ActionForm>
            </div>
            {u.id !== me.id && (
              <div className="card p-5">
                <h2 className="mb-1 font-medium">{u.active ? "Désactiver le compte" : "Réactiver le compte"}</h2>
                <p className="mb-3 text-xs text-text-3">
                  {u.active ? "La personne ne pourra plus se connecter ; son historique est conservé." : "La personne pourra de nouveau se connecter."}
                </p>
                <ActionForm
                  action={setUserActive.bind(null, id, !u.active)}
                  submitLabel={u.active ? "Désactiver" : "Réactiver"}
                  confirm={u.active ? "Désactiver ce compte ?" : undefined}
                >
                  {null}
                </ActionForm>
              </div>
            )}
          </div>
        )}
      </div>

      <section className="mt-8">
        <p className="eyebrow mb-3">Historique du compte</p>
        <div className="card overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Par</th>
                <th>Opération</th>
              </tr>
            </thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.id}>
                  <td className="whitespace-nowrap text-text-2">{formatDateTime(h.at)}</td>
                  <td className="text-text-2">{h.userName ?? "Système"}</td>
                  <td>{h.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
