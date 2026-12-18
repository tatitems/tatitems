import { beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "@/db/schema";
import { emailKey, phoneKey, probabilityFor, weighted } from "@/lib/crm";
import { convertProspect, createOpportunity, createProspect, DuplicateContact, loseProspect, moveOpportunity, updateProspect, type ProspectInput } from "@/lib/prospect";

let db: NodePgDatabase<typeof schema>;
const me = { id: "u1", name: "Testeur" };
const base: ProspectInput = { name: "Dr Alami", establishment: "Cabinet Alami", phone: "06 61 23 45 67", email: "Alami@Mail.ma", city: "Rabat", source: "Salon", need: "Ozone", products: "", salesRepId: null, nextAction: "", nextActionDate: null, consentDate: null, consentNote: "" };

beforeAll(async () => {
  const pg = drizzle(new PGlite(), { schema });
  await migrate(pg, { migrationsFolder: "./drizzle" });
  db = pg as unknown as NodePgDatabase<typeof schema>;
  await db.insert(schema.user).values({ id: "u1", name: "Testeur", email: "t@t.t", emailVerified: true, createdAt: new Date(), updatedAt: new Date() });
});

describe("règles", () => {
  it("clés de doublon et pondération", () => {
    expect(phoneKey("+212 6 61 23 45 67")).toBe(phoneKey("0661234567"));
    expect(phoneKey("12")).toBe("");
    expect(emailKey(" A@B.MA ")).toBe("a@b.ma");
    expect(weighted(10000, 60)).toBe(6000);
    expect(probabilityFor("won", 30)).toBe(100);
    expect(probabilityFor("lost", 30)).toBe(0);
    expect(probabilityFor("offer_sent", 35)).toBe(35);
    expect(probabilityFor("offer_sent")).toBe(60);
  });
});

describe("prospects et pipeline", () => {
  it("doublon par téléphone ou email, levé par force", async () => {
    const p = await db.transaction((tx) => createProspect(tx, me, base));
    await expect(db.transaction((tx) => createProspect(tx, me, { ...base, name: "Autre", phone: "+212661234567", email: "" }))).rejects.toBeInstanceOf(DuplicateContact);
    await expect(db.transaction((tx) => createProspect(tx, me, { ...base, name: "Autre", phone: "", email: "alami@mail.ma" }))).rejects.toBeInstanceOf(DuplicateContact);
    await db.transaction((tx) => createProspect(tx, me, { ...base, name: "Même numéro voulu" }, true));
    await expect(db.transaction((tx) => updateProspect(tx, p.id, { ...base, city: "Salé" }))).rejects.toBeInstanceOf(DuplicateContact); // l'autre fiche forcée
  });

  it("conversion en client : sans ressaisie, opportunités reprises, client signalé en doublon ensuite", async () => {
    const [p] = await db.select().from(schema.prospect).where(eq(schema.prospect.name, "Dr Alami"));
    const o = await db.transaction((tx) => createOpportunity(tx, me, { title: "Ozone", prospectId: p.id, customerId: null, amount: 12000, probability: null, expectedClose: null, products: "", salesRepId: null }));
    expect(o.probability).toBe(10);
    await db.transaction((tx) => moveOpportunity(tx, o.id, "offer_sent"));
    const r = await db.transaction((tx) => convertProspect(tx, p.id));
    expect(r.code).toBe("CLI-0001");
    const [c] = await db.select().from(schema.customer).where(eq(schema.customer.id, r.customerId));
    expect([c.name, c.contactName, c.phone, c.city]).toEqual(["Cabinet Alami", "Dr Alami", "06 61 23 45 67", "Rabat"]);
    const [o2] = await db.select().from(schema.opportunity).where(eq(schema.opportunity.id, o.id));
    expect([o2.customerId, o2.prospectId, o2.stage, o2.probability]).toEqual([r.customerId, null, "offer_sent", 60]);
    await expect(db.transaction((tx) => convertProspect(tx, p.id))).rejects.toThrow(/déjà devenu client/);
    const [forced] = await db.select().from(schema.prospect).where(eq(schema.prospect.name, "Même numéro voulu"));
    await db.transaction((tx) => loseProspect(tx, forced.id, "doublon"));
    await expect(db.transaction((tx) => createProspect(tx, me, { ...base, name: "Re", email: "" }))).rejects.toThrow(/client CLI-0001/);
  });

  it("opportunité : un seul rattachement, motif de perte, clôture définitive", async () => {
    const [c] = await db.select().from(schema.customer);
    await expect(db.transaction((tx) => createOpportunity(tx, me, { title: "x", prospectId: null, customerId: null, amount: 1, probability: null, expectedClose: null, products: "", salesRepId: null }))).rejects.toThrow(/prospect ou à un client/);
    const o = await db.transaction((tx) => createOpportunity(tx, me, { title: "Kits", prospectId: null, customerId: c.id, amount: 500, probability: null, expectedClose: null, products: "", salesRepId: null }));
    await expect(db.transaction((tx) => moveOpportunity(tx, o.id, "lost", " "))).rejects.toThrow(/motif/);
    await db.transaction((tx) => moveOpportunity(tx, o.id, "won"));
    const [w] = await db.select().from(schema.opportunity).where(eq(schema.opportunity.id, o.id));
    expect([w.stage, w.probability, w.closedAt !== null]).toEqual(["won", 100, true]);
    await expect(db.transaction((tx) => moveOpportunity(tx, o.id, "lost", "non"))).rejects.toThrow(/clôturée/);
  });

  it("prospect perdu : motif conservé, plus de doublon avec lui", async () => {
    const p = await db.transaction((tx) => createProspect(tx, me, { ...base, name: "Dr Z", phone: "0699999999", email: "" }));
    await db.transaction((tx) => loseProspect(tx, p.id, "pas de budget"));
    await expect(db.transaction((tx) => loseProspect(tx, p.id, "x"))).rejects.toThrow(/en cours/);
    await db.transaction((tx) => createProspect(tx, me, { ...base, name: "Dr Z bis", phone: "0699999999", email: "" }));
  });
});

import { activityState } from "@/lib/crm";
describe("activités", () => {
  it("état d'après la date et le statut", () => {
    expect(activityState({ status: "open", dueDate: "2026-12-17" }, "2026-12-18")).toBe("overdue");
    expect(activityState({ status: "open", dueDate: "2026-12-18" }, "2026-12-18")).toBe("today");
    expect(activityState({ status: "open", dueDate: "2026-12-19" }, "2026-12-18")).toBe("upcoming");
    expect(activityState({ status: "done", dueDate: "2026-12-01" }, "2026-12-18")).toBe("done");
  });
});

import { anonymizeCustomer, anonymizeProspect, exportPersonData } from "@/lib/privacy";
describe("loi 09-08", () => {
  it("export, puis anonymisation du prospect et du client", async () => {
    const [p] = await db.insert(schema.prospect).values({ name: "Dr Privé", phone: "0600000001", email: "p@x.ma", city: "Fès", createdByName: "T" }).returning();
    await db.insert(schema.activity).values({ type: "call", subject: "Appeler Dr Privé", notes: "tél perso", dueDate: "2026-12-20", prospectId: p.id, createdByName: "T" });
    const ex = await exportPersonData(db as never, "prospect", String(p.id));
    expect(ex.activites).toHaveLength(1);
    await anonymizeProspect(db as never, p.id);
    const [after] = await db.select().from(schema.prospect).where(eq(schema.prospect.id, p.id));
    expect([after.name, after.phone, after.email, after.status]).toEqual(["Anonymisé", "", "", "lost"]);
    const [act] = await db.select().from(schema.activity).where(eq(schema.activity.prospectId, p.id));
    expect([act.subject, act.notes]).toEqual(["Activité anonymisée", ""]);
    await expect(anonymizeProspect(db as never, p.id)).rejects.toThrow(/déjà/);

    await db.insert(schema.customer).values({ id: "cp", code: "CLI-PRIV", name: "Cabinet X", contactName: "Dr Y", phone: "0611", email: "c@x.ma", address: "rue 1" });
    await anonymizeCustomer(db as never, "cp");
    const [c] = await db.select().from(schema.customer).where(eq(schema.customer.id, "cp"));
    expect([c.name, c.contactName, c.phone, c.email, c.address, c.active]).toEqual(["Cabinet X", "Anonymisé", "", "", "", false]);
  });
});

import { receiveSiteRequest, siteRequestSchema } from "@/lib/site-request";
describe("demande du site", () => {
  it("validation, création, doublon signalé", async () => {
    expect(siteRequestSchema.safeParse({ name: "Dr S", consent: false, email: "a@b.ma" }).success).toBe(false);
    expect(siteRequestSchema.safeParse({ name: "Dr S", consent: true }).success).toBe(false); // ni email ni téléphone
    const input = siteRequestSchema.parse({ name: "Dr Site", clinic: "Cabinet Site", phone: "0677889900", consent: true, items: [{ name: "Bone Expander", qty: 2 }] });
    const p = await receiveSiteRequest(db as never, input, "2026-12-18");
    expect([p.source, p.consentDate, p.products, p.createdBy]).toEqual(["site", "2026-12-18", "Bone Expander × 2", null]);
    const [a] = await db.select().from(schema.activity).where(eq(schema.activity.prospectId, p.id));
    expect(a.dueDate).toBe("2026-12-18");
    const again = await receiveSiteRequest(db as never, input, "2026-12-18");
    expect(again.id).not.toBe(p.id);
    expect(again.need).toMatch(/Doublon possible/);
  });
});

describe("inscription formation du site", () => {
  it("crée un prospect et une activité formation", async () => {
    const input = siteRequestSchema.parse({ kind: "formation", formation: "Accréditation CPMH Brasília", name: "Dr Form", phone: "0655443322", consent: true });
    const p = await receiveSiteRequest(db as never, input, "2026-12-18");
    expect([p.source, p.nextAction]).toEqual(["site (formation)", "Rappeler pour l'inscription"]);
    expect(p.need).toMatch(/Inscription : Accréditation CPMH Brasília/);
    const [a] = await db.select().from(schema.activity).where(eq(schema.activity.prospectId, p.id));
    expect([a.type, a.subject]).toEqual(["training", "Inscription à une formation : Accréditation CPMH Brasília"]);
  });
});
