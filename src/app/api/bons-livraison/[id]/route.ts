import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { can, getCurrentUser } from "@/lib/authz";
import { readUpload } from "@/lib/storage";

/** Bon de livraison signé : utilisateur connecté (double authentification) avec accès aux ventes. */
export async function GET(_req: Request, ctx: RouteContext<"/api/bons-livraison/[id]">) {
  const user = await getCurrentUser();
  if (!user || !user.twoFactorEnabled || !can(user, "sales", "view")) return new Response("Accès refusé", { status: 403 });
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id)) return new Response("Introuvable", { status: 404 });
  const [d] = await db.select().from(schema.delivery).where(eq(schema.delivery.id, id));
  if (!d?.signedKey) return new Response("Introuvable", { status: 404 });
  const body = await readUpload(d.signedKey).catch(() => null);
  if (!body) return new Response("Fichier absent du serveur", { status: 404 });
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": d.signedMime ?? "application/octet-stream",
      "Content-Length": String(body.length),
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(d.signedName ?? "bon-signe")}`,
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
