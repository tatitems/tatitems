import "server-only";
import { and, desc, eq, lte } from "drizzle-orm";
import { db, schema } from "@/db";

/** Délai d'alerte d'expiration des lots, en jours (Paramètres › Seuils et alertes). */
export async function expiryAlertDays() {
  const [row] = await db.select().from(schema.approvalThreshold).where(eq(schema.approvalThreshold.key, "expiry_alert"));
  const n = Number(row?.value);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : 90;
}

/** Seuil de validation (Paramètres › Seuils et alertes), ex. purchase_order en MAD. */
export async function thresholdValue(key: string, fallback: number) {
  const [row] = await db.select().from(schema.approvalThreshold).where(eq(schema.approvalThreshold.key, key));
  const n = Number(row?.value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/** Dernier taux connu (MAD pour 1 unité de devise) à la date donnée ou avant ; 1 pour le dirham. */
export async function rateOn(currency: string, day: string) {
  if (currency === "MAD") return { rate: 1, day };
  const [r] = await db
    .select()
    .from(schema.exchangeRate)
    .where(and(eq(schema.exchangeRate.currency, currency), lte(schema.exchangeRate.day, day)))
    .orderBy(desc(schema.exchangeRate.day))
    .limit(1);
  return r ? { rate: Number(r.rateToMad), day: r.day } : null;
}
