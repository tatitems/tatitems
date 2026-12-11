"use server";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { assertPermission } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { failure, fromZod, type ActionState } from "@/lib/action-state";

const PATH = "/administration/parametres";
const opt = (re: RegExp, msg: string) => z.string().trim().refine((v) => v === "" || re.test(v), msg);

const companyInput = z.object({
  legalName: z.string().trim().min(1, "Obligatoire."),
  tradeName: z.string().trim().min(1, "Obligatoire."),
  address: z.string().trim(),
  city: z.string().trim(),
  phone: z.string().trim(),
  email: z.string().trim().refine((v) => v === "" || z.email().safeParse(v).success, "Email invalide."),
  website: z.string().trim(),
  ice: opt(/^\d{15}$/, "L'ICE compte 15 chiffres."),
  taxId: z.string().trim(),
  tradeRegister: z.string().trim(),
  professionalTax: z.string().trim(),
  cnss: z.string().trim(),
  bankName: z.string().trim(),
  rib: opt(/^\d{24}$/, "Le RIB compte 24 chiffres (sans espaces)."),
});

export async function saveCompany(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("settings", "edit");
    // ICE et RIB : espaces retirés avant contrôle.
    const raw = Object.fromEntries(
      [...form.entries()].map(([k, v]) => [k, k === "rib" || k === "ice" ? String(v).replace(/\s/g, "") : String(v)]),
    );
    const parsed = companyInput.safeParse(raw);
    if (!parsed.success) return fromZod(parsed.error);
    await db.transaction(async (tx) => {
      const [before] = await tx.select().from(schema.companySettings).where(eq(schema.companySettings.id, 1));
      await tx
        .insert(schema.companySettings)
        .values({ id: 1, ...parsed.data, updatedAt: new Date() })
        .onConflictDoUpdate({ target: schema.companySettings.id, set: { ...parsed.data, updatedAt: new Date() } });
      await writeAudit(tx, me, { action: "update", entity: "settings", entityId: "company", summary: "Modification des informations de l'entreprise", before, after: parsed.data });
    });
    revalidatePath(PATH);
    return { ok: true, message: "Informations de l'entreprise enregistrées." };
  } catch (e) {
    return failure(e);
  }
}

const amount = z.string().trim().transform((v) => v.replace(",", ".")).pipe(z.string().regex(/^\d+(\.\d{1,2})?$/, "Nombre invalide."));

export async function saveThresholds(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("settings", "edit");
    const rows = await db.select().from(schema.approvalThreshold);
    const values: Record<string, string> = {};
    const fieldErrors: Record<string, string> = {};
    for (const r of rows) {
      const p = amount.safeParse(String(form.get(r.key) ?? ""));
      if (p.success) values[r.key] = p.data;
      else fieldErrors[r.key] = "Nombre invalide.";
    }
    if (Object.keys(fieldErrors).length) return { ok: false, message: "Vérifiez les champs signalés.", fieldErrors };
    await db.transaction(async (tx) => {
      for (const r of rows) await tx.update(schema.approvalThreshold).set({ value: values[r.key] }).where(eq(schema.approvalThreshold.key, r.key));
      await writeAudit(tx, me, {
        action: "update",
        entity: "settings",
        entityId: "thresholds",
        summary: "Modification des seuils de validation",
        before: Object.fromEntries(rows.map((r) => [r.key, r.value])),
        after: values,
      });
    });
    revalidatePath(PATH);
    return { ok: true, message: "Seuils enregistrés." };
  } catch (e) {
    return failure(e);
  }
}

export async function addTaxRate(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("settings", "edit");
    const parsed = z
      .object({ label: z.string().trim().min(2, "Libellé obligatoire."), rate: amount })
      .safeParse({ label: form.get("label"), rate: form.get("rate") });
    if (!parsed.success) return fromZod(parsed.error);
    const rate = Number(parsed.data.rate);
    if (rate > 100) return { ok: false, fieldErrors: { rate: "Taux supérieur à 100 %." } };
    const id = `TVA${String(rate).replace(".", "_")}`;
    await db.transaction(async (tx) => {
      const res = await tx.insert(schema.taxRate).values({ id, label: parsed.data.label, rate: rate.toFixed(2) }).onConflictDoNothing().returning();
      if (!res.length) throw new Error("Ce taux existe déjà.");
      await writeAudit(tx, me, { action: "create", entity: "settings", entityId: `tax:${id}`, summary: `Ajout du taux de TVA ${rate} %`, after: res[0] });
    });
    revalidatePath(PATH);
    return { ok: true, message: "Taux ajouté." };
  } catch (e) {
    return failure(e);
  }
}

export async function setDefaultTaxRate(id: string, _: ActionState, __: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("settings", "edit");
    await db.transaction(async (tx) => {
      await tx.update(schema.taxRate).set({ isDefault: false });
      await tx.update(schema.taxRate).set({ isDefault: true, active: true }).where(eq(schema.taxRate.id, id));
      await writeAudit(tx, me, { action: "update", entity: "settings", entityId: `tax:${id}`, summary: `Taux de TVA par défaut : ${id}` });
    });
    revalidatePath(PATH);
    return { ok: true, message: "Taux par défaut modifié." };
  } catch (e) {
    return failure(e);
  }
}

export async function addCurrency(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("settings", "edit");
    const parsed = z
      .object({ code: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Code ISO à 3 lettres (ex. GBP)."), name: z.string().trim().min(2, "Nom obligatoire.") })
      .safeParse({ code: form.get("code"), name: form.get("name") });
    if (!parsed.success) return fromZod(parsed.error);
    await db.transaction(async (tx) => {
      const res = await tx.insert(schema.currency).values(parsed.data).onConflictDoNothing().returning();
      if (!res.length) throw new Error("Cette devise existe déjà.");
      await writeAudit(tx, me, { action: "create", entity: "settings", entityId: `currency:${parsed.data.code}`, summary: `Ajout de la devise ${parsed.data.code}`, after: parsed.data });
    });
    revalidatePath(PATH);
    return { ok: true, message: "Devise ajoutée." };
  } catch (e) {
    return failure(e);
  }
}

export async function addExchangeRate(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("settings", "edit");
    const parsed = z
      .object({
        currency: z.string().regex(/^[A-Z]{3}$/),
        day: z.iso.date("Date invalide."),
        rate: z.string().trim().transform((v) => v.replace(",", ".")).pipe(z.string().regex(/^\d+(\.\d{1,6})?$/, "Taux invalide.")),
      })
      .safeParse({ currency: form.get("currency"), day: form.get("day"), rate: form.get("rate") });
    if (!parsed.success) return fromZod(parsed.error);
    if (parsed.data.currency === "MAD") return { ok: false, fieldErrors: { currency: "Le MAD est la devise de référence." } };
    if (Number(parsed.data.rate) <= 0) return { ok: false, fieldErrors: { rate: "Le taux doit être positif." } };
    await db.transaction(async (tx) => {
      await tx
        .insert(schema.exchangeRate)
        .values({ currency: parsed.data.currency, day: parsed.data.day, rateToMad: parsed.data.rate })
        .onConflictDoUpdate({ target: [schema.exchangeRate.currency, schema.exchangeRate.day], set: { rateToMad: parsed.data.rate } });
      await writeAudit(tx, me, {
        action: "update",
        entity: "settings",
        entityId: `rate:${parsed.data.currency}`,
        summary: `Taux ${parsed.data.currency} du ${parsed.data.day} : 1 ${parsed.data.currency} = ${parsed.data.rate} MAD`,
        after: parsed.data,
      });
    });
    revalidatePath(PATH);
    return { ok: true, message: "Taux de change enregistré." };
  } catch (e) {
    return failure(e);
  }
}

export async function saveDocumentType(code: string, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("settings", "edit");
    const parsed = z
      .object({
        prefix: z.string().trim().toUpperCase().regex(/^[A-Z]{1,6}$/, "1 à 6 lettres."),
        padding: z.coerce.number().int().min(3, "Au moins 3 chiffres.").max(8, "8 chiffres au plus."),
      })
      .safeParse({ prefix: form.get("prefix"), padding: form.get("padding") });
    if (!parsed.success) return fromZod(parsed.error);
    await db.transaction(async (tx) => {
      const [before] = await tx.select().from(schema.documentType).where(eq(schema.documentType.code, code));
      if (!before) throw new Error("Type de document inconnu.");
      await tx.update(schema.documentType).set(parsed.data).where(eq(schema.documentType.code, code));
      await writeAudit(tx, me, { action: "update", entity: "settings", entityId: `doctype:${code}`, summary: `Numérotation ${before.label} : ${parsed.data.prefix}`, before, after: parsed.data });
    });
    revalidatePath(PATH);
    return { ok: true, message: "Numérotation enregistrée." };
  } catch (e) {
    return failure(e);
  }
}

export async function addFiscalYear(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("settings", "edit");
    const parsed = z.coerce.number().int().min(2020).max(2100).safeParse(form.get("year"));
    if (!parsed.success) return { ok: false, fieldErrors: { year: "Année invalide." } };
    const year = parsed.data;
    await db.transaction(async (tx) => {
      const res = await tx.insert(schema.fiscalYear).values({ year, startsOn: `${year}-01-01`, endsOn: `${year}-12-31` }).onConflictDoNothing().returning();
      if (!res.length) throw new Error("Cet exercice existe déjà.");
      await writeAudit(tx, me, { action: "create", entity: "settings", entityId: `fy:${year}`, summary: `Ouverture de l'exercice ${year}` });
    });
    revalidatePath(PATH);
    return { ok: true, message: `Exercice ${year} ouvert.` };
  } catch (e) {
    return failure(e);
  }
}

/** Clôture définitive (SFD règle 16) : plus aucun document ne pourra y être créé ou modifié. */
export async function closeFiscalYear(year: number, _: ActionState, __: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("settings", "validate");
    await db.transaction(async (tx) => {
      const res = await tx.update(schema.fiscalYear).set({ closed: true }).where(eq(schema.fiscalYear.year, year)).returning();
      if (!res.length) throw new Error("Exercice introuvable.");
      await writeAudit(tx, me, { action: "close", entity: "settings", entityId: `fy:${year}`, summary: `Clôture de l'exercice ${year}` });
    });
    revalidatePath(PATH);
    return { ok: true, message: `Exercice ${year} clôturé.` };
  } catch (e) {
    return failure(e);
  }
}

/* Listes simples : dépôts, unités, modes de paiement. */
const LISTS = {
  warehouse: { table: schema.warehouse, label: "dépôt" },
  unit: { table: schema.unit, label: "unité" },
  paymentMethod: { table: schema.paymentMethod, label: "mode de paiement" },
} as const;
export type ListKind = keyof typeof LISTS;

const listInput = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{2,10}$/, "2 à 10 lettres ou chiffres."),
  label: z.string().trim().min(2, "Libellé obligatoire."),
});

export async function addListItem(kind: ListKind, _: ActionState, form: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("settings", "edit");
    const def = LISTS[kind];
    if (!def) throw new Error("Liste inconnue.");
    const parsed = listInput.safeParse({ code: form.get("code"), label: form.get("label") });
    if (!parsed.success) return fromZod(parsed.error);
    const { code, label } = parsed.data;
    await db.transaction(async (tx) => {
      const res =
        kind === "warehouse"
          ? await tx.insert(schema.warehouse).values({ code, name: label, quarantine: form.get("quarantine") === "on" }).onConflictDoNothing().returning()
          : await tx.insert(def.table as typeof schema.unit).values({ code, label }).onConflictDoNothing().returning();
      if (!res.length) throw new Error("Ce code existe déjà.");
      await writeAudit(tx, me, { action: "create", entity: "settings", entityId: `${kind}:${code}`, summary: `Ajout ${def.label} ${code} – ${label}`, after: res[0] });
    });
    revalidatePath(PATH);
    return { ok: true, message: "Ajouté." };
  } catch (e) {
    return failure(e);
  }
}

export async function toggleListItem(kind: ListKind, code: string, active: boolean, _: ActionState, __: FormData): Promise<ActionState> {
  try {
    const me = await assertPermission("settings", "edit");
    const def = LISTS[kind];
    if (!def) throw new Error("Liste inconnue.");
    await db.transaction(async (tx) => {
      const t = def.table as typeof schema.unit;
      const res = await tx.update(t).set({ active }).where(eq(t.code, code)).returning();
      if (!res.length) throw new Error("Élément introuvable.");
      await writeAudit(tx, me, { action: active ? "reactivate" : "deactivate", entity: "settings", entityId: `${kind}:${code}`, summary: `${active ? "Réactivation" : "Désactivation"} ${def.label} ${code}` });
    });
    revalidatePath(PATH);
    return { ok: true };
  } catch (e) {
    return failure(e);
  }
}
