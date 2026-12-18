import { timingSafeEqual } from "node:crypto";
import { db } from "@/db";
import { writeAudit } from "@/lib/audit";
import { todayMorocco } from "@/lib/lots";
import { receiveSiteRequest, siteRequestSchema } from "@/lib/site-request";

/**
 * Demande de devis du site vitrine (phase 8). Protégée par une clé (en-tête x-site-key) et limitée à 5 demandes par heure et par adresse.
 * shortcut: la clé figure dans le JavaScript du site, donc lisible ; elle écarte les robots simples. La limite est en mémoire (une instance) ; pour mieux, passer par un petit relais côté serveur.
 */
const hits = new Map<string, number[]>();
const cors = () => ({ "Access-Control-Allow-Origin": process.env.SITE_ORIGIN ?? "", "Access-Control-Allow-Headers": "content-type, x-site-key", "Access-Control-Allow-Methods": "POST, OPTIONS", Vary: "Origin" });
const json = (status: number, body: object) => Response.json(body, { status, headers: { ...cors(), "Cache-Control": "no-store" } });

export const OPTIONS = () => new Response(null, { status: 204, headers: cors() });

export async function POST(req: Request) {
  const key = process.env.SITE_API_KEY;
  if (!key || key.length < 24) return json(503, { ok: false, message: "Service non configuré." });
  const given = Buffer.from(req.headers.get("x-site-key") ?? "");
  const want = Buffer.from(key);
  if (given.length !== want.length || !timingSafeEqual(given, want)) return json(403, { ok: false, message: "Accès refusé." });
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "?";
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 36e5);
  if (recent.length >= 5) return json(429, { ok: false, message: "Trop de demandes, réessayez plus tard." });
  hits.set(ip, [...recent, now]);
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json(400, { ok: false, message: "Corps JSON invalide." });
  }
  // Champ piège du formulaire (_honey) : un robot le remplit, on répond « ok » sans rien enregistrer.
  if (typeof body === "object" && body && "_honey" in body && (body as { _honey?: unknown })._honey) return json(200, { ok: true });
  const p = siteRequestSchema.safeParse(body);
  if (!p.success) return json(422, { ok: false, message: p.error.issues[0]?.message ?? "Demande invalide." });
  const prospect = await db.transaction(async (tx) => {
    const r = await receiveSiteRequest(tx, p.data, todayMorocco());
    await writeAudit(tx, null, { action: "create", entity: "prospect", entityId: String(r.id), summary: `${p.data.kind === "formation" ? "Inscription à une formation" : "Demande de devis"} reçue du site : ${r.establishment || r.name}` });
    return r;
  });
  return json(201, { ok: true, id: prospect.id });
}
