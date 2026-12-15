import { can, getCurrentUser } from "@/lib/authz";
import { buildTemplate } from "@/lib/excel";
import { IMPORTS, isImportKind } from "@/lib/imports";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Modèle Excel vierge d'un import, construit avec les listes de la base (unités, TVA, dépôts…). */
export async function GET(_: Request, ctx: RouteContext<"/api/modeles/[kind]">) {
  const user = await getCurrentUser();
  if (!user || !user.twoFactorEnabled) return new Response("Accès refusé", { status: 403 });
  const { kind } = await ctx.params;
  if (!isImportKind(kind)) return new Response("Introuvable", { status: 404 });
  const def = IMPORTS[kind];
  if (!can(user, def.module, def.action)) return new Response("Accès refusé", { status: 403 });
  const body = await buildTemplate(def.importer.title, await def.importer.columns(user));
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": XLSX,
      "Content-Disposition": `attachment; filename="${def.file}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
