import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { can, getCurrentUser } from "@/lib/authz";
import { readUpload } from "@/lib/storage";

/** Sert une photo ou un document d'un produit, seulement à un utilisateur connecté avec le droit Catalogue. */
export async function GET(req: Request, ctx: RouteContext<"/api/fichiers/[id]">) {
  const user = await getCurrentUser();
  if (!user || !user.twoFactorEnabled || !can(user, "products", "view")) return new Response("Accès refusé", { status: 403 });

  const { id } = await ctx.params;
  const [f] = await db.select().from(schema.productFile).where(eq(schema.productFile.id, id));
  if (!f) return new Response("Introuvable", { status: 404 });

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
