"use server";
import { randomBytes, randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { and, eq, inArray, ne } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { z } from "zod";
import { db, schema } from "@/db";
import { assertPermission } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { failure, fromZod, type ActionState } from "@/lib/action-state";

const tempPassword = () => randomBytes(9).toString("base64url"); // 12 caractères

const userInput = z.object({
  name: z.string().trim().min(2, "Nom trop court.").max(120),
  email: z.email("Email invalide.").transform((v) => v.toLowerCase()),
  roles: z.array(z.string()).min(1, "Choisissez au moins un rôle."),
});

async function assertRolesExist(ids: string[]) {
  const found = await db.select({ id: schema.role.id }).from(schema.role).where(inArray(schema.role.id, ids));
  if (found.length !== ids.length) throw new Error("Rôle inconnu.");
}

export async function createUser(_: ActionState, form: FormData): Promise<ActionState> {
  let newId: string;
  try {
    const me = await assertPermission("users", "create");
    const parsed = userInput.safeParse({ name: form.get("name"), email: form.get("email"), roles: form.getAll("roles") });
    if (!parsed.success) return fromZod(parsed.error);
    const { name, email, roles } = parsed.data;
    await assertRolesExist(roles);

    const [dup] = await db.select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.email, email));
    if (dup) return { ok: false, fieldErrors: { email: "Un compte existe déjà avec cet email." } };

    const password = tempPassword();
    const hash = await hashPassword(password);
    newId = randomUUID();
    await db.transaction(async (tx) => {
      await tx.insert(schema.user).values({ id: newId, name, email, emailVerified: true });
      await tx.insert(schema.account).values({ id: randomUUID(), accountId: newId, providerId: "credential", userId: newId, password: hash });
      await tx.insert(schema.userRole).values(roles.map((roleId) => ({ userId: newId, roleId })));
      await writeAudit(tx, me, { action: "create", entity: "user", entityId: newId, summary: `Création du compte ${email}`, after: { name, email, roles } });
    });
    revalidatePath("/administration/utilisateurs");
    return {
      ok: true,
      message: `Compte créé pour ${name}. À sa première connexion, la personne activera la double authentification.`,
      reveal: { label: "Mot de passe provisoire", value: password },
    };
  } catch (e) {
    return failure(e);
  }
}

export async function updateUser(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("users", "edit");
    const parsed = userInput.safeParse({ name: form.get("name"), email: form.get("email"), roles: form.getAll("roles") });
    if (!parsed.success) return fromZod(parsed.error);
    const { name, email, roles } = parsed.data;
    await assertRolesExist(roles);

    if (id === me.id && !roles.includes("admin") && me.roles.some((r) => r.id === "admin")) {
      return { ok: false, message: "Vous ne pouvez pas retirer votre propre rôle Administrateur." };
    }
    const [dup] = await db
      .select({ id: schema.user.id })
      .from(schema.user)
      .where(and(eq(schema.user.email, email), ne(schema.user.id, id)));
    if (dup) return { ok: false, fieldErrors: { email: "Un autre compte utilise cet email." } };

    await db.transaction(async (tx) => {
      const [before] = await tx.select({ name: schema.user.name, email: schema.user.email }).from(schema.user).where(eq(schema.user.id, id));
      if (!before) throw new Error("Compte introuvable.");
      const beforeRoles = (await tx.select({ r: schema.userRole.roleId }).from(schema.userRole).where(eq(schema.userRole.userId, id))).map((x) => x.r);
      await tx.update(schema.user).set({ name, email, updatedAt: new Date() }).where(eq(schema.user.id, id));
      await tx.delete(schema.userRole).where(eq(schema.userRole.userId, id));
      await tx.insert(schema.userRole).values(roles.map((roleId) => ({ userId: id, roleId })));
      await writeAudit(tx, me, {
        action: "update",
        entity: "user",
        entityId: id,
        summary: `Modification du compte ${email}`,
        before: { ...before, roles: beforeRoles },
        after: { name, email, roles },
      });
    });
    revalidatePath("/administration/utilisateurs");
    return { ok: true, message: "Modifications enregistrées." };
  } catch (e) {
    return failure(e);
  }
}

export async function setUserActive(id: string, active: boolean, _: ActionState, __: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("users", "edit");
    if (id === me.id && !active) return { ok: false, message: "Vous ne pouvez pas désactiver votre propre compte." };
    await db.transaction(async (tx) => {
      const [u] = await tx.select({ email: schema.user.email }).from(schema.user).where(eq(schema.user.id, id));
      if (!u) throw new Error("Compte introuvable.");
      await tx.update(schema.user).set({ active, updatedAt: new Date() }).where(eq(schema.user.id, id));
      // Désactiver ferme immédiatement toutes les sessions ouvertes.
      if (!active) await tx.delete(schema.session).where(eq(schema.session.userId, id));
      await writeAudit(tx, me, {
        action: active ? "reactivate" : "deactivate",
        entity: "user",
        entityId: id,
        summary: `${active ? "Réactivation" : "Désactivation"} du compte ${u.email}`,
        before: { active: !active },
        after: { active },
      });
    });
    revalidatePath("/administration/utilisateurs");
    return { ok: true, message: active ? "Compte réactivé." : "Compte désactivé ; ses sessions sont fermées." };
  } catch (e) {
    return failure(e);
  }
}

export async function resetPassword(id: string, _: ActionState, __: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("users", "edit");
    const password = tempPassword();
    const hash = await hashPassword(password);
    await db.transaction(async (tx) => {
      const [u] = await tx.select({ email: schema.user.email }).from(schema.user).where(eq(schema.user.id, id));
      if (!u) throw new Error("Compte introuvable.");
      const res = await tx
        .update(schema.account)
        .set({ password: hash, updatedAt: new Date() })
        .where(and(eq(schema.account.userId, id), eq(schema.account.providerId, "credential")))
        .returning({ id: schema.account.id });
      if (!res.length) throw new Error("Ce compte n'a pas de mot de passe.");
      await tx.delete(schema.session).where(eq(schema.session.userId, id));
      await writeAudit(tx, me, { action: "reset_password", entity: "user", entityId: id, summary: `Réinitialisation du mot de passe de ${u.email}` });
    });
    return { ok: true, message: "Mot de passe réinitialisé ; les sessions du compte sont fermées.", reveal: { label: "Nouveau mot de passe provisoire", value: password } };
  } catch (e) {
    return failure(e);
  }
}

/** Téléphone perdu : la personne devra réactiver la double authentification à sa prochaine connexion. */
export async function resetTwoFactor(id: string, _: ActionState, __: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("users", "edit");
    await db.transaction(async (tx) => {
      const [u] = await tx.select({ email: schema.user.email }).from(schema.user).where(eq(schema.user.id, id));
      if (!u) throw new Error("Compte introuvable.");
      await tx.delete(schema.twoFactor).where(eq(schema.twoFactor.userId, id));
      await tx.update(schema.user).set({ twoFactorEnabled: false, updatedAt: new Date() }).where(eq(schema.user.id, id));
      await tx.delete(schema.session).where(eq(schema.session.userId, id));
      await writeAudit(tx, me, { action: "reset_2fa", entity: "user", entityId: id, summary: `Réinitialisation de la double authentification de ${u.email}` });
    });
    revalidatePath("/administration/utilisateurs");
    return { ok: true, message: "Double authentification réinitialisée. La personne la réactivera à sa prochaine connexion." };
  } catch (e) {
    return failure(e);
  }
}
