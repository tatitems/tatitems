import { randomUUID } from "node:crypto";
import { and, eq, ne, or, sql } from "drizzle-orm";
import type { Tx } from "@/db";
import * as schema from "@/db/schema";
import { nextCustomerCode } from "@/lib/customer-input";
import { emailKey, isClosed, phoneKey, probabilityFor, STAGES, type Stage } from "@/lib/crm";

type Me = { id: string | null; name: string };

export type ProspectInput = {
  name: string;
  establishment: string;
  phone: string;
  email: string;
  city: string;
  source: string;
  need: string;
  products: string;
  salesRepId: string | null;
  nextAction: string;
  nextActionDate: string | null;
  consentDate: string | null;
  consentNote: string;
};

/** Doublons : même téléphone (9 derniers chiffres) ou même email, parmi les prospects et les clients. */
export class DuplicateContact extends Error {
  constructor(public where: string) {
    super(`Doublon possible : ${where} a le même téléphone ou le même email.`);
  }
}

async function findDuplicate(tx: Tx, phone: string, email: string, exceptProspect?: number) {
  const pk = phoneKey(phone);
  const ek = emailKey(email);
  if (!pk && !ek) return null;
  const digits = (col: unknown) => sql`right(regexp_replace(${col}, '\\D', '', 'g'), 9)`;
  const [p] = await tx
    .select({ id: schema.prospect.id, name: schema.prospect.name, est: schema.prospect.establishment })
    .from(schema.prospect)
    .where(and(eq(schema.prospect.status, "open"), exceptProspect ? ne(schema.prospect.id, exceptProspect) : undefined, or(pk ? sql`${digits(schema.prospect.phone)} = ${pk}` : undefined, ek ? sql`lower(${schema.prospect.email}) = ${ek}` : undefined)));
  if (p) return `le prospect ${p.est || p.name}`;
  const [c] = await tx
    .select({ code: schema.customer.code, name: schema.customer.name })
    .from(schema.customer)
    .where(or(pk ? sql`${digits(schema.customer.phone)} = ${pk}` : undefined, ek ? sql`lower(${schema.customer.email}) = ${ek}` : undefined));
  return c ? `le client ${c.code} ${c.name}` : null;
}

export async function createProspect(tx: Tx, me: Me, input: ProspectInput, force = false) {
  if (!force) {
    const dup = await findDuplicate(tx, input.phone, input.email);
    if (dup) throw new DuplicateContact(dup);
  }
  const [p] = await tx.insert(schema.prospect).values({ ...input, createdBy: me.id, createdByName: me.name }).returning();
  return p;
}

export async function updateProspect(tx: Tx, id: number, input: ProspectInput, force = false) {
  const [before] = await tx.select().from(schema.prospect).where(eq(schema.prospect.id, id)).for("update");
  if (!before) throw new Error("Prospect introuvable.");
  if (before.status === "converted") throw new Error("Ce prospect est devenu client : modifiez la fiche client.");
  if (!force) {
    const dup = await findDuplicate(tx, input.phone, input.email, id);
    if (dup) throw new DuplicateContact(dup);
  }
  await tx.update(schema.prospect).set({ ...input, updatedAt: new Date() }).where(eq(schema.prospect.id, id));
  return before;
}

/** Le prospect devient client sans ressaisie ; ses opportunités suivent le client. */
export async function convertProspect(tx: Tx, id: number) {
  const [p] = await tx.select().from(schema.prospect).where(eq(schema.prospect.id, id)).for("update");
  if (!p) throw new Error("Prospect introuvable.");
  if (p.status === "converted") throw new Error("Ce prospect est déjà devenu client.");
  const customerId = randomUUID();
  const code = await nextCustomerCode(tx);
  await tx.insert(schema.customer).values({ id: customerId, code, name: p.establishment || p.name, contactName: p.establishment ? p.name : "", phone: p.phone, email: p.email, city: p.city, salesRepId: p.salesRepId, notes: p.need });
  await tx.update(schema.prospect).set({ status: "converted", customerId, updatedAt: new Date() }).where(eq(schema.prospect.id, id));
  await tx.update(schema.opportunity).set({ customerId, prospectId: null, updatedAt: new Date() }).where(eq(schema.opportunity.prospectId, id));
  return { prospect: p, customerId, code };
}

export async function loseProspect(tx: Tx, id: number, reason: string) {
  const [p] = await tx.select().from(schema.prospect).where(eq(schema.prospect.id, id)).for("update");
  if (!p) throw new Error("Prospect introuvable.");
  if (p.status !== "open") throw new Error("Seul un prospect en cours peut être marqué perdu.");
  await tx.update(schema.prospect).set({ status: "lost", lostReason: reason, updatedAt: new Date() }).where(eq(schema.prospect.id, id));
  return p;
}

export type OppInput = { title: string; prospectId: number | null; customerId: string | null; amount: number; probability: number | null; expectedClose: string | null; products: string; salesRepId: string | null };

export async function createOpportunity(tx: Tx, me: Me, input: OppInput) {
  if (!!input.prospectId === !!input.customerId) throw new Error("Rattachez l'opportunité à un prospect ou à un client, pas aux deux.");
  const stage: Stage = "new";
  const [o] = await tx
    .insert(schema.opportunity)
    .values({ ...input, amount: input.amount.toFixed(2), stage, probability: probabilityFor(stage, input.probability ?? undefined), createdBy: me.id, createdByName: me.name })
    .returning();
  return o;
}

export async function moveOpportunity(tx: Tx, id: number, stage: Stage, lostReason?: string) {
  const [o] = await tx.select().from(schema.opportunity).where(eq(schema.opportunity.id, id)).for("update");
  if (!o) throw new Error("Opportunité introuvable.");
  if (isClosed(o.stage)) throw new Error("Cette opportunité est clôturée.");
  if (stage === "lost" && !(lostReason ?? "").trim()) throw new Error("Indiquez le motif de perte.");
  const closed = isClosed(stage);
  await tx
    .update(schema.opportunity)
    .set({ stage, probability: probabilityFor(stage, STAGES[o.stage as Stage]?.probability === o.probability ? undefined : o.probability), lostReason: stage === "lost" ? lostReason!.trim() : null, closedAt: closed ? new Date() : null, updatedAt: new Date() })
    .where(eq(schema.opportunity.id, id));
  return { ...o, stage };
}
