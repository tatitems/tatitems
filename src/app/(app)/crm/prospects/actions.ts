"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/db";
import { assertPermission } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { failure, fromZod, type ActionState } from "@/lib/action-state";
import { isStage, STAGES } from "@/lib/crm";
import { todayMorocco } from "@/lib/lots";
import { convertProspect, createOpportunity, createProspect, loseProspect, moveOpportunity, updateProspect } from "@/lib/prospect";

const s = (f: FormData, k: string) => String(f.get(k) ?? "");
const txt = (max: number) => z.string().trim().max(max, `${max} caractères au plus.`);
const optDate = z.string().trim().transform((v) => v || null).pipe(z.iso.date("Date invalide.").nullable());

const prospectInput = z.object({
  name: z.string().trim().min(2, "Nom obligatoire.").max(120),
  establishment: txt(200),
  phone: txt(40),
  email: z.union([z.literal(""), z.email("Email invalide.").max(160)]),
  city: txt(100),
  source: txt(120),
  need: txt(2000),
  products: txt(500),
  salesRepId: z.string().trim().max(80).transform((v) => v || null),
  nextAction: txt(300),
  nextActionDate: optDate,
  consentDate: optDate,
  consentNote: txt(300),
});
const FIELDS = Object.keys(prospectInput.shape);

/** Aucune donnée de patient dans le CRM (Q8) : le besoin décrit le matériel, jamais une personne soignée. */
export async function saveProspect(id: number | null, _: ActionState, form: FormData): Promise<ActionState> {
  let newId = id ?? 0;
  try {
    const me = await assertPermission("crm", id ? "edit" : "create");
    const p = prospectInput.safeParse(Object.fromEntries(FIELDS.map((k) => [k, s(form, k)])));
    if (!p.success) return fromZod(p.error);
    if (!p.data.phone && !p.data.email) return { ok: false, message: "Indiquez au moins un téléphone ou un email.", fieldErrors: { phone: "Téléphone ou email obligatoire." } };
    if (p.data.consentDate && p.data.consentDate > todayMorocco()) return { ok: false, fieldErrors: { consentDate: "La date du consentement est dans le futur." } };
    const force = form.get("force") === "on";
    await db.transaction(async (tx) => {
      if (id) {
        await updateProspect(tx, id, p.data, force);
        await writeAudit(tx, me, { action: "update", entity: "prospect", entityId: String(id), summary: `Prospect modifié : ${p.data.establishment || p.data.name}` });
      } else {
        const r = await createProspect(tx, me, p.data, force);
        newId = r.id;
        await writeAudit(tx, me, { action: "create", entity: "prospect", entityId: String(r.id), summary: `Prospect créé : ${p.data.establishment || p.data.name}${p.data.source ? ` (${p.data.source})` : ""}` });
      }
    });
    revalidatePath("/crm", "layout");
    if (id) return { ok: true, message: "Prospect enregistré." };
  } catch (e) {
    return failure(e);
  }
  redirect(`/crm/prospects/${newId}`);
}

export async function convertProspectAction(id: number, _: ActionState, _form: FormData): Promise<ActionState> {
  let customerId = "";
  try {
    const me = await assertPermission("crm", "create");
    await db.transaction(async (tx) => {
      const r = await convertProspect(tx, id);
      customerId = r.customerId;
      await writeAudit(tx, me, { action: "convert", entity: "prospect", entityId: String(id), summary: `Prospect devenu client ${r.code}` });
      await writeAudit(tx, me, { action: "create", entity: "customer", entityId: r.customerId, summary: `Client créé depuis un prospect : ${r.code}` });
    });
    revalidatePath("/crm", "layout");
  } catch (e) {
    return failure(e);
  }
  redirect(`/crm/clients/${customerId}`);
}

export async function loseProspectAction(id: number, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("crm", "edit");
    const why = s(form, "why").trim();
    if (why.length < 3) return { ok: false, message: "Vérifiez les champs signalés.", fieldErrors: { why: "Indiquez le motif." } };
    await db.transaction(async (tx) => {
      await loseProspect(tx, id, why);
      await writeAudit(tx, me, { action: "lose", entity: "prospect", entityId: String(id), summary: `Prospect perdu : ${why.slice(0, 300)}` });
    });
    revalidatePath("/crm", "layout");
    return { ok: true, message: "Prospect marqué perdu." };
  } catch (e) {
    return failure(e);
  }
}

const oppInput = z.object({
  title: z.string().trim().min(2, "Donnez un titre.").max(200),
  amount: z.string().trim().transform((v) => Number(v.replace(/\s/g, "").replace(",", "."))).pipe(z.number("Montant : nombre attendu.").min(0).max(1e10)),
  probability: z.string().trim().transform((v) => (v === "" ? null : Number(v))).pipe(z.number().int("Entier attendu.").min(0).max(100).nullable()),
  expectedClose: optDate,
  products: txt(500),
  salesRepId: z.string().trim().max(80).transform((v) => v || null),
});

export async function saveOpportunity(target: { prospectId: number | null; customerId: string | null }, _: ActionState, form: FormData): Promise<ActionState> {
  let newId = 0;
  try {
    const me = await assertPermission("crm", "create");
    const p = oppInput.safeParse(Object.fromEntries(Object.keys(oppInput.shape).map((k) => [k, s(form, k)])));
    if (!p.success) return fromZod(p.error);
    await db.transaction(async (tx) => {
      const o = await createOpportunity(tx, me, { ...p.data, ...target });
      newId = o.id;
      await writeAudit(tx, me, { action: "create", entity: "opportunity", entityId: String(o.id), summary: `Opportunité « ${o.title} » de ${p.data.amount.toFixed(2)} MAD` });
    });
    revalidatePath("/crm", "layout");
  } catch (e) {
    return failure(e);
  }
  redirect(`/crm/opportunites/${newId}`);
}

export async function moveOpportunityAction(id: number, stage: string, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("crm", "edit");
    if (!isStage(stage)) return { ok: false, message: "Étape inconnue." };
    await db.transaction(async (tx) => {
      const o = await moveOpportunity(tx, id, stage, s(form, "why"));
      await writeAudit(tx, me, { action: "stage", entity: "opportunity", entityId: String(id), summary: `« ${o.title} » : ${STAGES[stage].label}${stage === "lost" ? ` (${s(form, "why").trim().slice(0, 200)})` : ""}` });
    });
    revalidatePath("/crm", "layout");
    return { ok: true, message: `Étape : ${STAGES[stage].label}.` };
  } catch (e) {
    return failure(e);
  }
}
