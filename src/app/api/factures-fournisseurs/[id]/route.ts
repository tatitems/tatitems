import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { can, getCurrentUser } from "@/lib/authz";
import { readUpload } from "@/lib/storage";

/** Facture fournisseur scannée : utilisateur connecté (double authentification) avec Achats et le droit « coûts ». */
export async function GET(_req: Request, ctx: RouteContext<"/api/factures-fournisseurs/[id]">) {
  const user = await getCurrentUser();
  if (!user || !user.twoFactorEnabled || !can(user, "purchases", "view") || !user.permissions.has("special:costs")) return new Response("Accès refusé", { status: 403 });
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id)) return new Response("Introuvable", { status: 404 });
  const [inv] = await db.select().from(schema.supplierInvoice).where(eq(schema.supplierInvoice.id, id));
  if (!inv?.fileKey) return new Response("Introuvable", { status: 404 });
  const body = await readUpload(inv.fileKey).catch(() => null);
  if (!body) return new Response("Fichier absent du serveur", { status: 404 });
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": inv.fileMime ?? "application/octet-stream",
      "Content-Length": String(body.length),
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(inv.fileName ?? "facture")}`,
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
