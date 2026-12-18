import { db, type Tx } from "@/db";
import { writeAudit } from "@/lib/audit";
import { can, getCurrentUser } from "@/lib/authz";
import { exportPersonData } from "@/lib/privacy";

/** Droit d'accès (loi 09-08) : toutes les données d'un prospect ou d'un client, en JSON. L'export est tracé. */
export async function GET(_: Request, ctx: RouteContext<"/api/donnees-personnelles/[kind]/[id]">) {
  const user = await getCurrentUser();
  if (!user || !user.twoFactorEnabled || !can(user, "crm", "export")) return new Response("Accès refusé", { status: 403 });
  const { kind, id } = await ctx.params;
  if (kind !== "prospect" && kind !== "customer") return new Response("Introuvable", { status: 404 });
  try {
    const data = await db.transaction(async (tx) => {
      const d = await exportPersonData(tx as unknown as Tx, kind, id);
      await writeAudit(tx, { id: user.id, name: user.name }, { action: "export", entity: kind, entityId: id, summary: "Export des données personnelles (loi 09-08)" });
      return d;
    });
    return new Response(JSON.stringify(data, null, 2), {
      headers: { "Content-Type": "application/json; charset=utf-8", "Content-Disposition": `attachment; filename="donnees-${kind}-${id}.json"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
    });
  } catch (e) {
    return new Response(e instanceof Error ? e.message : "Erreur", { status: 404 });
  }
}
