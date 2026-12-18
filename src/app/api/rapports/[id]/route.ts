import { can, getCurrentUser } from "@/lib/authz";
import { buildExport } from "@/lib/excel";
import { todayMorocco } from "@/lib/lots";
import { isPeriod, periodRange } from "@/lib/period";
import { reportById } from "@/lib/reports";

/** Export Excel d'un rapport, avec sa période. */
export async function GET(req: Request, ctx: RouteContext<"/api/rapports/[id]">) {
  const user = await getCurrentUser();
  if (!user || !user.twoFactorEnabled || !can(user, "reports", "export")) return new Response("Accès refusé", { status: 403 });
  const r = reportById((await ctx.params).id);
  if (!r || (r.costs && !user.permissions.has("special:costs"))) return new Response("Rapport introuvable", { status: 404 });
  const sp = new URL(req.url).searchParams;
  const today = todayMorocco();
  const p = sp.get("periode") ?? "month";
  const { from, to } = periodRange(isPeriod(p) ? p : "month", today, sp.get("du") ?? undefined, sp.get("au") ?? undefined);
  const t = await r.build({ from, to, today });
  const body = await buildExport(r.label.slice(0, 31), t.headers, t.rows);
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${r.id}-${r.period ? `${from}_${to}` : today}.xlsx"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
