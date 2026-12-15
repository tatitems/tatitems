import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { can, getCurrentUser } from "@/lib/authz";
import { readUpload } from "@/lib/storage";

/** Facture de frais d'un dossier d'import : utilisateur connecté (double authentification), Achats et droit « coûts ». */
export async function GET(_req: Request, ctx: RouteContext<"/api/frais-import/[id]">) {
  const user = await getCurrentUser();
  if (!user || !user.twoFactorEnabled || !can(user, "purchases", "view") || !user.permissions.has("special:costs")) return new Response("Accès refusé", { status: 403 });
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id)) return new Response("Introuvable", { status: 404 });
  const [c] = await db.select().from(schema.importCost).where(eq(schema.importCost.id, id));
  if (!c?.fileKey) return new Response("Introuvable", { status: 404 });
  const body = await readUpload(c.fileKey).catch(() => null);
  if (!body) return new Response("Fichier absent du serveur", { status: 404 });
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": c.fileMime ?? "application/octet-stream",
      "Content-Length": String(body.length),
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(c.fileName ?? "frais")}`,
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
