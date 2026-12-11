"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { count, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { assertPermission } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { failure, fromZod, type ActionState } from "@/lib/action-state";
import { ACTIONS, MODULES, SPECIAL } from "@/lib/permissions";

const VALID = new Set<string>([
  ...MODULES.flatMap((m) => ACTIONS.map((a) => `${m.id}:${a.id}`)),
  ...SPECIAL.map((s) => `special:${s.id}`),
]);

const roleInput = z.object({
  name: z.string().trim().min(2, "Nom trop court.").max(80),
  description: z.string().trim().max(300),
  perms: z.array(z.string()).refine((a) => a.every((p) => VALID.has(p)), "Permission inconnue."),
});

function slug(s: string) {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
}

export async function createRole(_: ActionState, form: FormData): Promise<ActionState> {
  let id = "";
  try {
    const me = await assertPermission("users", "create");
    const parsed = roleInput.safeParse({ name: form.get("name"), description: form.get("description") ?? "", perms: [] });
    if (!parsed.success) return fromZod(parsed.error);
    id = slug(parsed.data.name);
    if (!id) return { ok: false, fieldErrors: { name: "Nom invalide." } };
    const [exists] = await db.select({ id: schema.role.id }).from(schema.role).where(eq(schema.role.id, id));
    if (exists) return { ok: false, fieldErrors: { name: "Un rôle porte déjà ce nom." } };
    await db.transaction(async (tx) => {
      await tx.insert(schema.role).values({ id, name: parsed.data.name, description: parsed.data.description });
      await writeAudit(tx, me, { action: "create", entity: "role", entityId: id, summary: `Création du rôle ${parsed.data.name}`, after: parsed.data });
    });
  } catch (e) {
    return failure(e);
  }
  redirect(`/administration/roles/${id}`);
}

export async function updateRole(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("users", "edit");
    const parsed = roleInput.safeParse({ name: form.get("name"), description: form.get("description") ?? "", perms: form.getAll("perm") });
    if (!parsed.success) return fromZod(parsed.error);
    const { name, description, perms } = parsed.data;

    // Garde-fou : le rôle Administrateur garde toujours la gestion des comptes et des rôles.
    if (id === "admin" && !["users:view", "users:edit"].every((p) => perms.includes(p))) {
      return { ok: false, message: "Le rôle Administrateur doit garder « Utilisateurs et rôles : consulter et modifier »." };
    }

    await db.transaction(async (tx) => {
      const [before] = await tx.select().from(schema.role).where(eq(schema.role.id, id));
      if (!before) throw new Error("Rôle introuvable.");
      const beforePerms = (await tx.select().from(schema.rolePermission).where(eq(schema.rolePermission.roleId, id))).map(
        (p) => `${p.module}:${p.action}`,
      );
      await tx.update(schema.role).set({ name, description }).where(eq(schema.role.id, id));
      await tx.delete(schema.rolePermission).where(eq(schema.rolePermission.roleId, id));
      if (perms.length) {
        await tx.insert(schema.rolePermission).values(
          perms.map((p) => {
            const [module, action] = p.split(":");
            return { roleId: id, module, action };
          }),
        );
      }
      const added = perms.filter((p) => !beforePerms.includes(p));
      const removed = beforePerms.filter((p) => !perms.includes(p));
      await writeAudit(tx, me, {
        action: "update",
        entity: "role",
        entityId: id,
        summary: `Modification du rôle ${name} (${added.length} droit(s) ajouté(s), ${removed.length} retiré(s))`,
        before: { name: before.name, description: before.description, permissions: beforePerms },
        after: { name, description, permissions: perms },
      });
    });
    revalidatePath("/administration/roles");
    return { ok: true, message: "Rôle enregistré. Les droits s'appliquent dès la prochaine page ouverte par ses utilisateurs." };
  } catch (e) {
    return failure(e);
  }
}

export async function deleteRole(id: string, _: ActionState, __: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("users", "delete");
    const [r] = await db.select().from(schema.role).where(eq(schema.role.id, id));
    if (!r) return { ok: false, message: "Rôle introuvable." };
    if (r.system) return { ok: false, message: "Les rôles livrés avec le TMS ne peuvent pas être supprimés." };
    const [{ n }] = await db.select({ n: count() }).from(schema.userRole).where(eq(schema.userRole.roleId, id));
    if (n > 0) return { ok: false, message: `Ce rôle est attribué à ${n} compte(s) : retirez-le d'abord.` };
    await db.transaction(async (tx) => {
      await tx.delete(schema.role).where(eq(schema.role.id, id));
      await writeAudit(tx, me, { action: "delete", entity: "role", entityId: id, summary: `Suppression du rôle ${r.name}`, before: r });
    });
  } catch (e) {
    return failure(e);
  }
  redirect("/administration/roles");
}
