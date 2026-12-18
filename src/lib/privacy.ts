import { and, eq, inArray } from "drizzle-orm";
import type { Tx } from "@/db";
import * as schema from "@/db/schema";

export type PersonKind = "prospect" | "customer";
export const ANON = "Anonymisé";

/** Activités rattachées : le sujet et les notes peuvent citer la personne, on les vide. */
async function wipeActivities(tx: Tx, where: ReturnType<typeof eq>) {
  await tx.update(schema.activity).set({ subject: "Activité anonymisée", notes: "" }).where(where);
}

/**
 * Droit d'accès (loi 09-08) : tout ce que le TMS garde sur la personne, en un objet prêt à être remis.
 * Pour un client : fiche, opportunités, activités et références des documents commerciaux (numéros, dates, totaux).
 */
export async function exportPersonData(tx: Tx, kind: PersonKind, id: string) {
  if (kind === "prospect") {
    const pid = Number(id);
    const [p] = await tx.select().from(schema.prospect).where(eq(schema.prospect.id, pid));
    if (!p) throw new Error("Prospect introuvable.");
    return {
      type: "prospect",
      fiche: p,
      opportunites: await tx.select().from(schema.opportunity).where(eq(schema.opportunity.prospectId, pid)),
      activites: await tx.select().from(schema.activity).where(eq(schema.activity.prospectId, pid)),
    };
  }
  const [c] = await tx.select().from(schema.customer).where(eq(schema.customer.id, id));
  if (!c) throw new Error("Client introuvable.");
  const docs = <T extends { number: string | null }>(rows: T[]) => rows.map((r) => r);
  return {
    type: "client",
    fiche: c,
    opportunites: await tx.select().from(schema.opportunity).where(eq(schema.opportunity.customerId, id)),
    activites: await tx.select().from(schema.activity).where(eq(schema.activity.customerId, id)),
    devis: docs(await tx.select({ number: schema.quote.number, date: schema.quote.quoteDate, statut: schema.quote.status, totalTtc: schema.quote.totalTtc }).from(schema.quote).where(eq(schema.quote.customerId, id))),
    commandes: docs(await tx.select({ number: schema.salesOrder.number, date: schema.salesOrder.orderDate, statut: schema.salesOrder.status, totalTtc: schema.salesOrder.totalTtc }).from(schema.salesOrder).where(eq(schema.salesOrder.customerId, id))),
    factures: docs(await tx.select({ number: schema.salesInvoice.number, date: schema.salesInvoice.invoiceDate, statut: schema.salesInvoice.status, totalTtc: schema.salesInvoice.totalTtc }).from(schema.salesInvoice).where(eq(schema.salesInvoice.customerId, id))),
    paiements: docs(await tx.select({ number: schema.customerPayment.number, date: schema.customerPayment.paymentDate, statut: schema.customerPayment.status, totalTtc: schema.customerPayment.amount }).from(schema.customerPayment).where(eq(schema.customerPayment.customerId, id))),
  };
}

/** Droit à l'effacement d'un prospect : plus aucune donnée personnelle, la ligne reste pour les comptes du pipeline. */
export async function anonymizeProspect(tx: Tx, id: number) {
  const [p] = await tx.select().from(schema.prospect).where(eq(schema.prospect.id, id)).for("update");
  if (!p) throw new Error("Prospect introuvable.");
  if (p.name === ANON) throw new Error("Ce prospect est déjà anonymisé.");
  await tx
    .update(schema.prospect)
    .set({ name: ANON, establishment: "", phone: "", email: "", city: "", source: "", need: "", products: "", nextAction: "", nextActionDate: null, consentNote: "", status: p.status === "open" ? "lost" : p.status, lostReason: p.status === "open" ? "Anonymisé à la demande de la personne (loi 09-08)" : p.lostReason, updatedAt: new Date() })
    .where(eq(schema.prospect.id, id));
  await wipeActivities(tx, eq(schema.activity.prospectId, id));
  await tx.update(schema.opportunity).set({ title: "Opportunité anonymisée", products: "" }).where(eq(schema.opportunity.prospectId, id));
}

/**
 * Droit à l'effacement d'un client. Les factures et paiements se conservent (obligation comptable) :
 * la raison sociale et les identifiants fiscaux restent, les coordonnées et le contact sont effacés.
 */
export async function anonymizeCustomer(tx: Tx, id: string) {
  const [c] = await tx.select().from(schema.customer).where(eq(schema.customer.id, id)).for("update");
  if (!c) throw new Error("Client introuvable.");
  if (c.contactName === ANON) throw new Error("Ce client est déjà anonymisé.");
  const open = await tx.select({ n: schema.salesOrder.number }).from(schema.salesOrder).where(and(eq(schema.salesOrder.customerId, id), inArray(schema.salesOrder.status, ["confirmed", "preparing", "partial"])));
  if (open.length) throw new Error(`Commandes en cours (${open.map((o) => o.n).join(", ")}) : terminez-les avant d'anonymiser.`);
  // shortcut: si la raison sociale est un nom de personne (cabinet « Dr X »), elle reste car elle figure sur les factures ; à traiter avec le comptable.
  await tx.update(schema.customer).set({ contactName: ANON, contactRole: "", phone: "", email: "", address: "", notes: "", active: false }).where(eq(schema.customer.id, id));
  await wipeActivities(tx, eq(schema.activity.customerId, id));
}
