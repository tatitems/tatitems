import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm, Field } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { ACTIONS, MODULES, SPECIAL } from "@/lib/permissions";
import { deleteRole, updateRole } from "../actions";

export const metadata: Metadata = { title: "Rôle" };

export default async function RolePage({ params }: PageProps<"/administration/roles/[id]">) {
  const { id } = await params;
  const me = await requirePermission("users", "view");
  const [role] = await db.select().from(schema.role).where(eq(schema.role.id, id));
  if (!role) notFound();
  const granted = new Set(
    (await db.select().from(schema.rolePermission).where(eq(schema.rolePermission.roleId, id))).map((p) => `${p.module}:${p.action}`),
  );
  const editable = can(me, "users", "edit");

  return (
    <>
      <PageHeader
        eyebrow="Rôles et permissions"
        title={role.name}
        description={role.description}
        actions={
          <Link href="/administration/roles" className="btn btn-ghost">
            Retour
          </Link>
        }
      />
      <ActionForm action={updateRole.bind(null, id)} submitLabel="Enregistrer le rôle">
        <fieldset disabled={!editable} className="flex flex-col gap-6">
          <div className="card grid gap-4 p-6 sm:grid-cols-2">
            <Field name="name" label="Nom du rôle" defaultValue={role.name} required />
            <Field name="description" label="Description" defaultValue={role.description} />
          </div>
          <div className="card overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Module</th>
                  {ACTIONS.map((a) => (
                    <th key={a.id} className="text-center">
                      {a.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {MODULES.map((m) => (
                  <tr key={m.id}>
                    <td>
                      {m.label}
                      {m.phase > 1 && <span className="ml-2 text-xs text-text-3">phase {m.phase}</span>}
                    </td>
                    {ACTIONS.map((a) => (
                      <td key={a.id} className="text-center">
                        <input
                          type="checkbox"
                          name="perm"
                          value={`${m.id}:${a.id}`}
                          defaultChecked={granted.has(`${m.id}:${a.id}`)}
                          aria-label={`${m.label} : ${a.label}`}
                          className="size-4 accent-[var(--orange)]"
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="card p-6">
            {SPECIAL.map((s) => (
              <label key={s.id} className="flex items-center gap-3 text-sm">
                <input type="checkbox" name="perm" value={`special:${s.id}`} defaultChecked={granted.has(`special:${s.id}`)} className="size-4 accent-[var(--orange)]" />
                {s.label}
                <span className="text-xs text-text-3">(masqués pour les rôles sans ce droit)</span>
              </label>
            ))}
          </div>
        </fieldset>
      </ActionForm>
      {!role.system && can(me, "users", "delete") && (
        <div className="card mt-8 max-w-[480px] p-5">
          <h2 className="mb-1 font-medium">Supprimer ce rôle</h2>
          <p className="mb-3 text-xs text-text-3">Possible seulement s&apos;il n&apos;est attribué à aucun compte.</p>
          <ActionForm action={deleteRole.bind(null, id)} submitLabel="Supprimer" confirm="Supprimer ce rôle ?">
            {null}
          </ActionForm>
        </div>
      )}
    </>
  );
}
