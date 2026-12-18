import { z } from "zod";
import type { Tx } from "@/db";
import * as schema from "@/db/schema";
import { createProspect, DuplicateContact } from "@/lib/prospect";

/** Demande de devis envoyée par le formulaire du site vitrine (SFD 12, phase 8). */
export const siteRequestSchema = z
  .object({
    name: z.string().trim().min(2, "Nom manquant.").max(120),
    clinic: z.string().trim().max(120).default(""),
    email: z.union([z.literal(""), z.email("Email invalide.")]).default(""),
    phone: z.string().trim().max(40).default(""),
    city: z.string().trim().max(80).default(""),
    message: z.string().trim().max(2000).default(""),
    items: z.array(z.object({ name: z.string().trim().min(1).max(160), qty: z.number().int().min(1).max(99) })).max(30).default([]),
    consent: z.literal(true, "Consentement manquant."),
  })
  .refine((d) => d.email || d.phone, "Indiquez un email ou un téléphone.");
export type SiteRequest = z.infer<typeof siteRequestSchema>;

/**
 * Crée le prospect (source « site », consentement daté) et une activité de rappel pour aujourd'hui.
 * Un doublon n'est jamais refusé au visiteur : le prospect est créé et la fiche signale le doublon possible.
 */
export async function receiveSiteRequest(tx: Tx, input: SiteRequest, today: string) {
  const me = { id: null, name: "Site web" };
  const make = (need: string, force: boolean) =>
    createProspect(
      tx,
      me,
      {
        name: input.name,
        establishment: input.clinic,
        phone: input.phone,
        email: input.email,
        city: input.city,
        source: "site",
        need,
        products: input.items.map((i) => `${i.name} × ${i.qty}`).join("\n"),
        salesRepId: null,
        nextAction: "Rappeler pour le devis",
        nextActionDate: today,
        consentDate: today,
        consentNote: "Case cochée sur le formulaire de demande de devis du site",
      },
      force,
    );
  let need = input.message;
  let p;
  try {
    p = await make(need, false);
  } catch (e) {
    if (!(e instanceof DuplicateContact)) throw e;
    need = `${input.message}\n[Doublon possible : ${e.where}]`.trim();
    p = await make(need, true);
  }
  await tx.insert(schema.activity).values({ type: "followup", subject: "Rappeler : demande de devis reçue du site", notes: need.slice(0, 500), dueDate: today, prospectId: p.id, createdByName: "Site web" });
  return p;
}
