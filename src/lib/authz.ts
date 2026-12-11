import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { auth } from "@/lib/auth";
import type { ActionId, ModuleId, Permission } from "@/lib/permissions";

export type CurrentUser = {
  id: string;
  name: string;
  email: string;
  twoFactorEnabled: boolean;
  roles: { id: string; name: string }[];
  permissions: Set<Permission>;
};

/** Utilisateur connecté, avec ses rôles et permissions relus en base à chaque requête. */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const s = await auth.api.getSession({ headers: await headers() });
  if (!s) return null;

  const [u] = await db
    .select({ active: schema.user.active })
    .from(schema.user)
    .where(eq(schema.user.id, s.user.id));
  if (!u?.active) return null;

  const rows = await db
    .select({ roleId: schema.role.id, roleName: schema.role.name, module: schema.rolePermission.module, action: schema.rolePermission.action })
    .from(schema.userRole)
    .innerJoin(schema.role, eq(schema.role.id, schema.userRole.roleId))
    .leftJoin(schema.rolePermission, eq(schema.rolePermission.roleId, schema.role.id))
    .where(eq(schema.userRole.userId, s.user.id));

  const roles = new Map<string, string>();
  const permissions = new Set<Permission>();
  for (const r of rows) {
    roles.set(r.roleId, r.roleName);
    if (r.module && r.action) permissions.add(`${r.module}:${r.action}` as Permission);
  }

  return {
    id: s.user.id,
    name: s.user.name,
    email: s.user.email,
    twoFactorEnabled: Boolean((s.user as { twoFactorEnabled?: boolean }).twoFactorEnabled),
    roles: [...roles].map(([id, name]) => ({ id, name })),
    permissions,
  };
});

export function can(user: CurrentUser, module: ModuleId, action: ActionId = "view") {
  return user.permissions.has(`${module}:${action}`);
}

/** Pour les pages : connexion + double authentification obligatoires (SFD 17.2). */
export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/connexion");
  if (!user.twoFactorEnabled) redirect("/securite/double-authentification");
  return user;
}

export async function requirePermission(module: ModuleId, action: ActionId = "view") {
  const user = await requireUser();
  if (!can(user, module, action)) redirect("/acces-refuse");
  return user;
}

export class AccessDenied extends Error {
  constructor() {
    super("Accès refusé : vous n'avez pas la permission nécessaire.");
  }
}

/** Pour les actions serveur : jamais de redirection silencieuse, une erreur explicite. */
export async function assertPermission(module: ModuleId, action: ActionId) {
  const user = await getCurrentUser();
  if (!user || !user.twoFactorEnabled || !can(user, module, action)) throw new AccessDenied();
  return user;
}

export async function clientIp() {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? h.get("x-real-ip") ?? null;
}
