import "server-only";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";

/** Délai d'alerte d'expiration des lots, en jours (Paramètres › Seuils et alertes). */
export async function expiryAlertDays() {
  const [row] = await db.select().from(schema.approvalThreshold).where(eq(schema.approvalThreshold.key, "expiry_alert"));
  const n = Number(row?.value);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : 90;
}
