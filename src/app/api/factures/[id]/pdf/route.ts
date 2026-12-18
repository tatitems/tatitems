import { eq } from "drizzle-orm";
import { chromium } from "playwright-core";
import { db, schema } from "@/db";
import { can, getCurrentUser } from "@/lib/authz";

/** Un seul Chromium à la fois : le VPS a peu de mémoire. */
let queue: Promise<unknown> = Promise.resolve();

/** PDF d'une facture, d'un avoir ou d'une pro forma : la page d'impression, rendue par Chromium avec la session de l'utilisateur. */
export async function GET(req: Request, ctx: RouteContext<"/api/factures/[id]/pdf">) {
  const user = await getCurrentUser();
  if (!user || !user.twoFactorEnabled || !can(user, "invoicing", "view")) return new Response("Accès refusé", { status: 403 });
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id)) return new Response("Introuvable", { status: 404 });
  const [inv] = await db.select({ number: schema.salesInvoice.number, status: schema.salesInvoice.status }).from(schema.salesInvoice).where(eq(schema.salesInvoice.id, id));
  if (!inv?.number) return new Response("Introuvable : un brouillon n'a pas de PDF", { status: 404 });

  const run = async () => {
    // CHROMIUM_PATH : Chromium du conteneur ; sans lui (poste de développement), Edge installé avec Windows.
    const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox", "--disable-dev-shm-usage"] } : { channel: "msedge" });
    try {
      const ctx2 = await browser.newContext({ extraHTTPHeaders: { cookie: req.headers.get("cookie") ?? "" } });
      const page = await ctx2.newPage();
      const res = await page.goto(`http://127.0.0.1:${process.env.PORT ?? 3000}/ventes/factures/${id}/imprimer`, { waitUntil: "networkidle", timeout: 30_000 });
      if (!res?.ok() || !page.url().endsWith("/imprimer")) return null; // redirigé vers la connexion : pas de PDF
      return await page.pdf({ format: "A4", printBackground: true, margin: { top: "15mm", bottom: "15mm", left: "12mm", right: "12mm" } });
    } finally {
      await browser.close();
    }
  };
  const job = queue.then(run, run);
  queue = job.catch(() => null);
  const pdf = await job.catch(() => null);
  if (!pdf) return new Response("Le PDF n'a pas pu être généré", { status: 502 });
  return new Response(new Uint8Array(pdf), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${inv.number}.pdf"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
}
