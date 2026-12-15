"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db, schema, type Tx } from "@/db";
import { assertPermission } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { failure, fromZod, type ActionState } from "@/lib/action-state";
import { nextDocumentNumber } from "@/lib/numbering";
import { formatMoney } from "@/lib/purchase";
import { addDays, maxDiscountOf, needsDirection, QUOTE_EDITABLE, QUOTE_STATUS, quoteTotals, lineHt, type QuoteStatus } from "@/lib/quote";
import { todayMorocco } from "@/lib/lots";
import { thresholdValue } from "@/lib/settings";
import { moroccoYear } from "@/lib/stock-moves";

const num = (max: number, msg: string, scale: number) =>
  z
    .string()
    .trim()
    .transform((v) => v.replace(/\s/g, "").replace(",", "."))
    .pipe(z.string().regex(new RegExp(`^\\d+(\\.\\d{1,${scale}})?$`), msg))
    .transform(Number)
    .pipe(z.number().max(max, msg));

const lineInput = z.object({
  productId: z.string().min(1, "Choisissez un produit."),
  quantity: num(1e9, "Quantité invalide.", 3).refine((n) => n > 0, "Quantité positive attendue."),
  unitPrice: num(1e10, "Prix invalide.", 4),
  discountPct: num(100, "Remise entre 0 et 100 %.", 2),
  taxRate: num(100, "Taux de TVA invalide.", 2),
});
const quoteInput = z
  .object({
    customerId: z.string().min(1, "Choisissez un client."),
    quoteDate: z.iso.date("Date invalide."),
    validUntil: z.iso.date("Date invalide."),
    paymentTerms: z.string().trim().max(300),
    deliveryTerms: z.string().trim().max(300),
    notes: z.string().trim().max(3000),
    lines: z.array(lineInput).min(1, "Ajoutez au moins une ligne.").max(200, "200 lignes au plus."),
  })
  .refine((v) => v.validUntil >= v.quoteDate, { path: ["validUntil"], message: "La validité précède la date du devis." });
type QuoteData = z.infer<typeof quoteInput>;

const s = (f: FormData, k: string) => String(f.get(k) ?? "");

function parse(form: FormData) {
  let lines: unknown = [];
  try {
    lines = JSON.parse(s(form, "lines") || "[]");
  } catch {
    lines = [];
  }
  const parsed = quoteInput.safeParse({
    customerId: s(form, "customerId"),
    quoteDate: s(form, "quoteDate"),
    validUntil: s(form, "validUntil"),
    paymentTerms: s(form, "paymentTerms"),
    deliveryTerms: s(form, "deliveryTerms"),
    notes: s(form, "notes"),
    lines,
  });
  if (parsed.success) return parsed;
  const issue = parsed.error.issues.find((i) => i.path[0] === "lines" && typeof i.path[1] === "number");
  return { success: false as const, error: parsed.error, lineMessage: issue ? `Ligne ${Number(issue.path[1]) + 1} : ${issue.message}` : undefined };
}

async function checkRefs(tx: Tx, data: QuoteData) {
  const [c] = await tx.select().from(schema.customer).where(eq(schema.customer.id, data.customerId));
  if (!c) throw new Error("Client inconnu.");
  if (!c.active) throw new Error("Ce client est désactivé.");
  const prods = await tx.select().from(schema.product).where(inArray(schema.product.id, [...new Set(data.lines.map((l) => l.productId))]));
  const byId = new Map(prods.map((p) => [p.id, p]));
  data.lines.forEach((l, i) => {
    const p = byId.get(l.productId);
    if (!p) throw new Error(`Ligne ${i + 1} : produit inconnu.`);
    if (!p.active) throw new Error(`Ligne ${i + 1} : produit ${p.reference} désactivé.`);
    if (p.tracking === "serial" && !Number.isInteger(l.quantity)) throw new Error(`Ligne ${i + 1} : ${p.reference} se vend en unités entières.`);
  });
  return { customer: c, byId };
}

async function writeLines(tx: Tx, quoteId: number, data: QuoteData, byId: Map<string, typeof schema.product.$inferSelect>) {
  await tx.delete(schema.quoteLine).where(eq(schema.quoteLine.quoteId, quoteId));
  await tx.insert(schema.quoteLine).values(
    data.lines.map((l, i) => ({
      quoteId,
      position: i + 1,
      productId: l.productId,
      designation: byId.get(l.productId)!.designation,
      quantity: String(l.quantity),
      unitPrice: String(l.unitPrice),
      discountPct: String(l.discountPct),
      taxRate: String(l.taxRate),
      lineHt: String(lineHt(l)),
    })),
  );
  const t = quoteTotals(data.lines);
  return { totalHt: String(t.ht), totalTax: String(t.tax), totalTtc: String(t.ttc), maxDiscount: String(maxDiscountOf(data.lines)), t };
}

const head = (d: QuoteData) => ({ customerId: d.customerId, quoteDate: d.quoteDate, validUntil: d.validUntil, paymentTerms: d.paymentTerms, deliveryTerms: d.deliveryTerms, notes: d.notes });

export async function saveQuote(id: number | null, _: ActionState, form: FormData): Promise<ActionState> {
  let newId = 0;
  try {
    const me = await assertPermission("sales", id ? "edit" : "create");
    const parsed = parse(form);
    if (!parsed.success) {
      const st = fromZod(parsed.error);
      return { ...st, message: ("lineMessage" in parsed && parsed.lineMessage) || st.message };
    }
    const data = parsed.data;
    await db.transaction(async (tx) => {
      const { customer, byId } = await checkRefs(tx, data);
      if (id) {
        const [before] = await tx.select().from(schema.quote).where(eq(schema.quote.id, id)).for("update");
        if (!before) throw new Error("Devis introuvable.");
        if (!QUOTE_EDITABLE.includes(before.status as QuoteStatus)) throw new Error("Un devis validé ne se modifie plus : créez-en une nouvelle version.");
        const totals = await writeLines(tx, id, data, byId);
        // Modifier un devis à valider le renvoie en brouillon : la validation portait sur l'ancien contenu.
        await tx.update(schema.quote).set({ ...head(data), ...totals, status: "draft", updatedAt: new Date() }).where(eq(schema.quote.id, id));
        await writeAudit(tx, me, {
          action: "update",
          entity: "quote",
          entityId: String(id),
          summary: `Devis ${before.number} v${before.version} modifié : ${data.lines.length} ligne(s), ${formatMoney(totals.t.ttc, "MAD")} TTC${before.status === "pending" ? " (repassé en brouillon)" : ""}`,
        });
      } else {
        const number = await nextDocumentNumber(tx, "DEV", moroccoYear());
        const [q] = await tx.insert(schema.quote).values({ ...head(data), number, createdBy: me.id, createdByName: me.name }).returning();
        newId = q.id;
        const totals = await writeLines(tx, q.id, data, byId);
        await tx.update(schema.quote).set(totals).where(eq(schema.quote.id, q.id));
        await writeAudit(tx, me, { action: "create", entity: "quote", entityId: String(q.id), summary: `Devis ${number} créé pour ${customer.code} – ${customer.name} : ${data.lines.length} ligne(s), ${formatMoney(totals.t.ttc, "MAD")} TTC` });
      }
    });
    revalidatePath("/ventes/devis", "layout");
    if (id) return { ok: true, message: "Devis enregistré." };
  } catch (e) {
    return failure(e);
  }
  redirect(`/ventes/devis/${newId}`);
}

async function lock(tx: Tx, id: number) {
  const [q] = await tx.select().from(schema.quote).where(eq(schema.quote.id, id)).for("update");
  if (!q) throw new Error("Devis introuvable.");
  return q;
}
const label = (q: { number: string; version: number }) => `${q.number} v${q.version}`;
const done = (id: number, message: string): ActionState => {
  revalidatePath("/ventes/devis", "layout");
  revalidatePath(`/ventes/devis/${id}`);
  return { ok: true, message };
};
const reasonOf = (form: FormData) => s(form, "why").trim();
const needReason = (why: string): ActionState | null => (why.length < 3 ? { ok: false, message: "Vérifiez les champs signalés.", fieldErrors: { why: "Indiquez la raison." } } : null);

/** Validation : jusqu'à la remise maximale (Paramètres), le commercial valide lui-même ; au-delà, la direction (SFD 9.1). */
export async function submitQuote(id: number, _: ActionState, __: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("sales", "edit");
    const limit = await thresholdValue("max_discount", 10);
    let msg = "";
    await db.transaction(async (tx) => {
      const q = await lock(tx, id);
      if (q.status !== "draft") throw new Error("Seul un brouillon se soumet à validation.");
      const max = Number(q.maxDiscount);
      if (needsDirection(max, limit) && !me.permissions.has("sales:validate")) {
        await tx.update(schema.quote).set({ status: "pending", updatedAt: new Date() }).where(eq(schema.quote.id, id));
        await writeAudit(tx, me, { action: "submit", entity: "quote", entityId: String(id), summary: `Devis ${label(q)} soumis à la direction : remise de ${max} %, au-delà du maximum de ${limit} %` });
        msg = "Remise au-delà du maximum : le devis attend la validation de la direction.";
      } else {
        await tx.update(schema.quote).set({ status: "approved", approvedByName: me.name, approvedAt: new Date(), updatedAt: new Date() }).where(eq(schema.quote.id, id));
        await writeAudit(tx, me, { action: "validate", entity: "quote", entityId: String(id), summary: `Devis ${label(q)} validé (${formatMoney(q.totalTtc, "MAD")} TTC, remise max ${max} %)` });
        msg = "Devis validé : il peut être envoyé au client.";
      }
    });
    return done(id, msg);
  } catch (e) {
    return failure(e);
  }
}

export async function approveQuote(id: number, _: ActionState, __: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("sales", "validate");
    await db.transaction(async (tx) => {
      const q = await lock(tx, id);
      if (q.status !== "pending") throw new Error("Ce devis n'attend pas de validation.");
      await tx.update(schema.quote).set({ status: "approved", approvedByName: me.name, approvedAt: new Date(), updatedAt: new Date() }).where(eq(schema.quote.id, id));
      await writeAudit(tx, me, { action: "validate", entity: "quote", entityId: String(id), summary: `Devis ${label(q)} validé par la direction (remise max ${q.maxDiscount} %)` });
    });
    return done(id, "Devis validé.");
  } catch (e) {
    return failure(e);
  }
}

export async function rejectQuote(id: number, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("sales", "validate");
    const why = reasonOf(form);
    const bad = needReason(why);
    if (bad) return bad;
    await db.transaction(async (tx) => {
      const q = await lock(tx, id);
      if (q.status !== "pending") throw new Error("Ce devis n'attend pas de validation.");
      await tx.update(schema.quote).set({ status: "draft", updatedAt: new Date() }).where(eq(schema.quote.id, id));
      await writeAudit(tx, me, { action: "reject", entity: "quote", entityId: String(id), summary: `Devis ${label(q)} refusé par la direction, renvoyé en brouillon : ${why.slice(0, 300)}` });
    });
    return done(id, "Devis renvoyé en brouillon.");
  } catch (e) {
    return failure(e);
  }
}

export async function markQuoteSent(id: number, _: ActionState, __: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("sales", "edit");
    await db.transaction(async (tx) => {
      const q = await lock(tx, id);
      if (q.status !== "approved") throw new Error("Seul un devis validé s'envoie.");
      if (q.validUntil < todayMorocco()) throw new Error("Ce devis est expiré : faites-le revalider avant de l'envoyer.");
      await tx.update(schema.quote).set({ status: "sent", sentAt: new Date(), updatedAt: new Date() }).where(eq(schema.quote.id, id));
      await writeAudit(tx, me, { action: "send", entity: "quote", entityId: String(id), summary: `Devis ${label(q)} marqué envoyé au client` });
    });
    return done(id, "Devis marqué envoyé.");
  } catch (e) {
    return failure(e);
  }
}

/** Le client refuse, ou le devis est annulé : une raison est gardée. */
async function close(id: number, status: "refused" | "cancelled", form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("sales", "edit");
    const why = reasonOf(form);
    const bad = needReason(why);
    if (bad) return bad;
    await db.transaction(async (tx) => {
      const q = await lock(tx, id);
      const ok = status === "refused" ? ["approved", "sent"] : ["draft", "pending", "approved", "sent"];
      if (!ok.includes(q.status)) throw new Error(`Un devis « ${QUOTE_STATUS[q.status as QuoteStatus]?.label ?? q.status} » ne peut pas passer à cet état.`);
      await tx.update(schema.quote).set({ status, decidedAt: new Date(), closeReason: why.slice(0, 500), updatedAt: new Date() }).where(eq(schema.quote.id, id));
      await writeAudit(tx, me, { action: status === "refused" ? "refuse" : "cancel", entity: "quote", entityId: String(id), summary: `Devis ${label(q)} ${status === "refused" ? "refusé par le client" : "annulé"} : ${why.slice(0, 300)}` });
    });
    return done(id, status === "refused" ? "Refus du client enregistré." : "Devis annulé.");
  } catch (e) {
    return failure(e);
  }
}
export async function refuseQuote(id: number, _: ActionState, form: FormData): Promise<ActionState> {
  return close(id, "refused", form);
}
export async function cancelQuote(id: number, _: ActionState, form: FormData): Promise<ActionState> {
  return close(id, "cancelled", form);
}

/** Un devis expiré ne se transforme qu'après revalidation par la direction : nouvelle date de validité. */
export async function revalidateQuote(id: number, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("sales", "validate");
    const until = s(form, "validUntil");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(until) || until < todayMorocco()) return { ok: false, message: "Vérifiez les champs signalés.", fieldErrors: { validUntil: "Choisissez une date à venir." } };
    await db.transaction(async (tx) => {
      const q = await lock(tx, id);
      if (!["approved", "sent"].includes(q.status)) throw new Error("Seul un devis validé ou envoyé se revalide.");
      await tx.update(schema.quote).set({ validUntil: until, updatedAt: new Date() }).where(eq(schema.quote.id, id));
      await writeAudit(tx, me, {
        action: "revalidate",
        entity: "quote",
        entityId: String(id),
        summary: `Devis ${label(q)} revalidé jusqu'au ${until}`,
        before: { validUntil: q.validUntil },
        after: { validUntil: until },
      });
    });
    return done(id, "Devis revalidé.");
  } catch (e) {
    return failure(e);
  }
}

async function copyInto(tx: Tx, from: typeof schema.quote.$inferSelect, values: Partial<typeof schema.quote.$inferInsert> & { number: string }, me: { id: string; name: string }) {
  const today = todayMorocco();
  const [q] = await tx
    .insert(schema.quote)
    .values({
      customerId: from.customerId,
      quoteDate: today,
      validUntil: addDays(today, 30),
      paymentTerms: from.paymentTerms,
      deliveryTerms: from.deliveryTerms,
      notes: from.notes,
      totalHt: from.totalHt,
      totalTax: from.totalTax,
      totalTtc: from.totalTtc,
      maxDiscount: from.maxDiscount,
      createdBy: me.id,
      createdByName: me.name,
      ...values,
    })
    .returning();
  const lines = await tx.select().from(schema.quoteLine).where(eq(schema.quoteLine.quoteId, from.id)).orderBy(schema.quoteLine.position);
  if (lines.length) await tx.insert(schema.quoteLine).values(lines.map(({ id: _id, quoteId: _q, ...l }) => ({ ...l, quoteId: q.id })));
  return q;
}

/** Duplication : un nouveau devis, avec un nouveau numéro, pour le même client ou à adapter. */
export async function duplicateQuote(id: number, _: ActionState, __: FormData): Promise<ActionState> {
  let newId = 0;
  try {
    const me = await assertPermission("sales", "create");
    await db.transaction(async (tx) => {
      const q = await lock(tx, id);
      const number = await nextDocumentNumber(tx, "DEV", moroccoYear());
      const copy = await copyInto(tx, q, { number }, me);
      newId = copy.id;
      await writeAudit(tx, me, { action: "duplicate", entity: "quote", entityId: String(copy.id), summary: `Devis ${number} créé par duplication de ${label(q)}` });
    });
    revalidatePath("/ventes/devis", "layout");
  } catch (e) {
    return failure(e);
  }
  redirect(`/ventes/devis/${newId}`);
}

/** Révision : même numéro, version suivante en brouillon ; l'ancienne version est gardée (« remplacée »). */
export async function reviseQuote(id: number, _: ActionState, __: FormData): Promise<ActionState> {
  let newId = 0;
  try {
    const me = await assertPermission("sales", "edit");
    await db.transaction(async (tx) => {
      const q = await lock(tx, id);
      if (!["approved", "sent", "refused"].includes(q.status)) throw new Error("Seul un devis validé, envoyé ou refusé se révise.");
      const [next] = await tx.select({ id: schema.quote.id }).from(schema.quote).where(eq(schema.quote.previousId, id));
      if (next) throw new Error("Ce devis a déjà une version plus récente.");
      const copy = await copyInto(tx, q, { number: q.number, version: q.version + 1, previousId: q.id }, me);
      newId = copy.id;
      await tx.update(schema.quote).set({ status: "revised", decidedAt: new Date(), closeReason: `Remplacé par la version ${copy.version}`, updatedAt: new Date() }).where(eq(schema.quote.id, id));
      await writeAudit(tx, me, { action: "revise", entity: "quote", entityId: String(copy.id), summary: `Devis ${q.number} : version ${copy.version} créée à partir de la version ${q.version}` });
      await writeAudit(tx, me, { action: "revise", entity: "quote", entityId: String(id), summary: `Devis ${label(q)} remplacé par la version ${copy.version}` });
    });
    revalidatePath("/ventes/devis", "layout");
  } catch (e) {
    return failure(e);
  }
  redirect(`/ventes/devis/${newId}`);
}
