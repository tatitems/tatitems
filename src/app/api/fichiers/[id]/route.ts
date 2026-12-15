import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { can, getCurrentUser } from "@/lib/authz";
import { readUpload } from "@/lib/storage";

/**
 * Sert un fichier joint, seulement à un utilisateur connecté (double authentification faite)
 * qui a le droit de voir la fiche : Catalogue pour un produit, Achats pour un fournisseur.
 */
export async function GET(req: Request, ctx: RouteContext<"/api/fichiers/[id]">) {
  const user = await getCurrentUser();
  if (!user || !user.twoFactorEnabled) return new Response("Accès refusé", { status: 403 });

  const { id } = await ctx.params;
  const [pf] = await db.select().from(schema.productFile).where(eq(schema.productFile.id, id));
  const [sf] = pf ? [] : await db.select().from(schema.supplierFile).where(eq(schema.supplierFile.id, id));
  const f = pf ?? sf;
  if (!f) return new Response("Introuvable", { status: 404 });
  if (!can(user, pf ? "products" : "purchases", "view")) return new Response("Accès refusé", { status: 403 });

  const body = await readUpload(f.storageKey).catch(() => null);
  if (!body) return new Response("Fichier absent du serveur", { status: 404 });

  const download = new URL(req.url).searchParams.has("telecharger");
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": f.mime,
      "Content-Length": String(body.length),
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(f.name)}`,
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
