import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { can, getCurrentUser } from "@/lib/authz";
import { readUpload } from "@/lib/storage";

/** Justificatif d'une charge : utilisateur connecté (double authentification) avec le droit de voir les charges. */
export async function GET(_req: Request, ctx: RouteContext<"/api/justificatifs/[id]">) {
  const user = await getCurrentUser();
  if (!user || !user.twoFactorEnabled || !can(user, "expenses", "view")) return new Response("Accès refusé", { status: 403 });
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id)) return new Response("Introuvable", { status: 404 });
  const [e] = await db.select().from(schema.expense).where(eq(schema.expense.id, id));
  if (!e?.fileKey) return new Response("Introuvable", { status: 404 });
  const body = await readUpload(e.fileKey).catch(() => null);
  if (!body) return new Response("Fichier absent du serveur", { status: 404 });
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": e.fileMime ?? "application/octet-stream",
      "Content-Length": String(body.length),
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(e.fileName ?? "justificatif")}`,
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
