import type { Metadata } from "next";
import { asc, desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm, Field } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { formatDate } from "@/lib/format";
import {
  addCurrency,
  addExchangeRate,
  addFiscalYear,
  addListItem,
  addTaxRate,
  closeFiscalYear,
  saveCompany,
  saveDocumentType,
  saveThresholds,
  setDefaultTaxRate,
  toggleListItem,
  type ListKind,
} from "./actions";

export const metadata: Metadata = { title: "Paramètres" };

const SECTIONS = [
  ["entreprise", "Entreprise"],
  ["tva", "TVA"],
  ["devises", "Devises"],
  ["numerotation", "Numérotation"],
  ["exercices", "Exercices"],
  ["depots", "Dépôts"],
  ["unites", "Unités"],
  ["paiements", "Modes de paiement"],
  ["seuils", "Seuils"],
] as const;

function Section({ id, title, description, children }: { id: string; title: string; description?: string; children: React.ReactNode }) {
  return (
    <section id={id} className="card scroll-mt-24 p-6">
      <h2 className="text-lg font-medium">{title}</h2>
      {description && <p className="mt-1 mb-5 text-sm text-text-2">{description}</p>}
      {!description && <div className="mb-5" />}
      {children}
    </section>
  );
}

export default async function SettingsPage() {
  const me = await requirePermission("settings", "view");
  const edit = can(me, "settings", "edit");

  const [company] = await db.select().from(schema.companySettings).where(eq(schema.companySettings.id, 1));
  const taxes = await db.select().from(schema.taxRate).orderBy(asc(schema.taxRate.rate));
  const currencies = await db.select().from(schema.currency).orderBy(asc(schema.currency.code));
  const rates = await db.select().from(schema.exchangeRate).orderBy(desc(schema.exchangeRate.day)).limit(12);
  const docTypes = await db.select().from(schema.documentType).orderBy(asc(schema.documentType.label));
  const years = await db.select().from(schema.fiscalYear).orderBy(desc(schema.fiscalYear.year));
  const warehouses = await db.select().from(schema.warehouse).orderBy(asc(schema.warehouse.name));
  const units = await db.select().from(schema.unit).orderBy(asc(schema.unit.label));
  const methods = await db.select().from(schema.paymentMethod).orderBy(asc(schema.paymentMethod.label));
  const thresholds = await db.select().from(schema.approvalThreshold).orderBy(asc(schema.approvalThreshold.key));
  const thisYear = Number(new Intl.DateTimeFormat("en", { year: "numeric", timeZone: "Africa/Casablanca" }).format(new Date()));
  const c = company ?? ({} as Partial<typeof schema.companySettings.$inferSelect>);

  const list = (kind: ListKind, rows: { code: string; label: string; active: boolean; extra?: string }[]) => (
    <>
      <div className="mb-5 overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>Code</th>
              <th>Libellé</th>
              <th>État</th>
              {edit && <th />}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.code}>
                <td className="font-mono text-sm">{r.code}</td>
                <td>
                  {r.label} {r.extra && <span className="badge badge-accent ml-2">{r.extra}</span>}
                </td>
                <td>{r.active ? <span className="badge badge-ok">Actif</span> : <span className="badge">Inactif</span>}</td>
                {edit && (
                  <td className="text-right">
                    <ActionForm action={toggleListItem.bind(null, kind, r.code, !r.active)} submitLabel={r.active ? "Désactiver" : "Réactiver"} className="inline">
                      {null}
                    </ActionForm>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {edit && (
        <ActionForm action={addListItem.bind(null, kind)} resetOnSuccess submitLabel="Ajouter" className="grid items-end gap-3 sm:grid-cols-[140px_1fr_auto]">
          <Field name="code" label="Code" required />
          <Field name="label" label="Libellé" required />
          {kind === "warehouse" && (
            <label className="flex items-center gap-2 pb-3 text-sm text-text-2">
              <input type="checkbox" name="quarantine" className="accent-[var(--orange)]" /> Quarantaine
            </label>
          )}
        </ActionForm>
      )}
    </>
  );

  return (
    <>
      <PageHeader
        eyebrow="Administration"
        title="Paramètres"
        description="Réglages communs à tous les modules. Chaque modification est inscrite au journal d'activité."
      />
      <nav aria-label="Sections" className="mb-6 flex flex-wrap gap-2">
        {SECTIONS.map(([id, label]) => (
          <a key={id} href={`#${id}`} className="badge hover:border-accent hover:text-accent">
            {label}
          </a>
        ))}
      </nav>

      <div className="flex flex-col gap-6">
        <Section id="entreprise" title="Entreprise" description="Identité légale reprise sur les devis, factures et bons. À compléter avec les informations officielles de TATI.">
          <ActionForm action={saveCompany}>
            <fieldset disabled={!edit} className="grid gap-4 sm:grid-cols-2">
              <Field name="legalName" label="Raison sociale" defaultValue={c.legalName} required />
              <Field name="tradeName" label="Nom commercial" defaultValue={c.tradeName} required />
              <Field name="address" label="Adresse" defaultValue={c.address} />
              <Field name="city" label="Ville" defaultValue={c.city} />
              <Field name="phone" label="Téléphone" defaultValue={c.phone} />
              <Field name="email" label="Email" defaultValue={c.email} />
              <Field name="website" label="Site web" defaultValue={c.website} />
              <Field name="ice" label="ICE" defaultValue={c.ice} hint="15 chiffres" inputMode="numeric" />
              <Field name="taxId" label="Identifiant fiscal (IF)" defaultValue={c.taxId} />
              <Field name="tradeRegister" label="Registre du commerce (RC)" defaultValue={c.tradeRegister} />
              <Field name="professionalTax" label="Taxe professionnelle (TP)" defaultValue={c.professionalTax} />
              <Field name="cnss" label="CNSS" defaultValue={c.cnss} />
              <Field name="bankName" label="Banque" defaultValue={c.bankName} />
              <Field name="rib" label="RIB" defaultValue={c.rib} hint="24 chiffres" inputMode="numeric" />
            </fieldset>
          </ActionForm>
        </Section>

        <Section id="tva" title="Taux de TVA" description="Décision Q4 : taux normal pour toutes les familles, modifiable produit par produit. Calcul sur le total HT de chaque taux (Q5).">
          <div className="mb-5 overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Libellé</th>
                  <th>Taux</th>
                  <th>Par défaut</th>
                  {edit && <th />}
                </tr>
              </thead>
              <tbody>
                {taxes.map((t) => (
                  <tr key={t.id}>
                    <td>{t.label}</td>
                    <td>{Number(t.rate).toLocaleString("fr-MA")} %</td>
                    <td>{t.isDefault ? <span className="badge badge-accent">Par défaut</span> : "—"}</td>
                    {edit && (
                      <td className="text-right">
                        {!t.isDefault && (
                          <ActionForm action={setDefaultTaxRate.bind(null, t.id)} submitLabel="Mettre par défaut" className="inline">
                            {null}
                          </ActionForm>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {edit && (
            <ActionForm action={addTaxRate} resetOnSuccess submitLabel="Ajouter un taux" className="grid items-end gap-3 sm:grid-cols-[1fr_140px_auto]">
              <Field name="label" label="Libellé" placeholder="ex. TVA taux réduit" required />
              <Field name="rate" label="Taux (%)" inputMode="decimal" required />
            </ActionForm>
          )}
        </Section>

        <Section id="devises" title="Devises et taux de change" description="Décision Q11 : le taux retenu est celui du jour de la facture fournisseur. 1 unité de devise = X MAD.">
          <div className="mb-5 flex flex-wrap gap-2">
            {currencies.map((cur) => (
              <span key={cur.code} className="badge">
                {cur.code} · {cur.name}
              </span>
            ))}
          </div>
          <div className="mb-5 overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Devise</th>
                  <th>Taux en MAD</th>
                </tr>
              </thead>
              <tbody>
                {rates.length === 0 && (
                  <tr>
                    <td colSpan={3} className="text-text-3">
                      Aucun taux saisi.
                    </td>
                  </tr>
                )}
                {rates.map((r) => (
                  <tr key={r.id}>
                    <td>{formatDate(r.day)}</td>
                    <td>{r.currency}</td>
                    <td>{Number(r.rateToMad).toLocaleString("fr-MA", { maximumFractionDigits: 6 })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {edit && (
            <div className="grid gap-6 lg:grid-cols-2">
              <ActionForm action={addExchangeRate} resetOnSuccess submitLabel="Enregistrer le taux" className="grid items-end gap-3 sm:grid-cols-3">
                <label className="field">
                  <span>Devise</span>
                  <select name="currency" className="input">
                    {currencies
                      .filter((cur) => cur.code !== "MAD" && cur.active)
                      .map((cur) => (
                        <option key={cur.code}>{cur.code}</option>
                      ))}
                  </select>
                </label>
                <Field name="day" label="Date" type="date" required />
                <Field name="rate" label="1 devise = … MAD" inputMode="decimal" required />
              </ActionForm>
              <ActionForm action={addCurrency} resetOnSuccess submitLabel="Ajouter une devise" className="grid items-end gap-3 sm:grid-cols-[100px_1fr]">
                <Field name="code" label="Code ISO" maxLength={3} required />
                <Field name="name" label="Nom" required />
              </ActionForm>
            </div>
          )}
        </Section>

        <Section id="numerotation" title="Numérotation des documents" description="Décision Q6 : préfixe, année, numéro ; une séquence par type et par exercice, sans trou. Le numéro est attribué à la validation.">
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Document</th>
                  <th>Exemple</th>
                  <th>{edit ? "Préfixe et nombre de chiffres" : "Préfixe"}</th>
                </tr>
              </thead>
              <tbody>
                {docTypes.map((d) => (
                  <tr key={d.code}>
                    <td>{d.label}</td>
                    <td className="font-mono text-sm text-accent">
                      {d.prefix}-{thisYear}-{"1".padStart(d.padding, "0")}
                    </td>
                    <td>
                      {edit ? (
                        <ActionForm action={saveDocumentType.bind(null, d.code)} submitLabel="OK" className="flex items-end gap-2">
                          <Field name="prefix" label="Préfixe" defaultValue={d.prefix} className="input w-24" />
                          <Field name="padding" label="Chiffres" type="number" min={3} max={8} defaultValue={d.padding} className="input w-20" />
                        </ActionForm>
                      ) : (
                        d.prefix
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        <Section id="exercices" title="Exercices" description="Un exercice clôturé est verrouillé : aucun document ne peut plus y être créé ou modifié (SFD règle 16).">
          <div className="mb-5 overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Exercice</th>
                  <th>Du</th>
                  <th>Au</th>
                  <th>État</th>
                  {can(me, "settings", "validate") && <th />}
                </tr>
              </thead>
              <tbody>
                {years.map((y) => (
                  <tr key={y.year}>
                    <td className="font-medium">{y.year}</td>
                    <td>{formatDate(y.startsOn)}</td>
                    <td>{formatDate(y.endsOn)}</td>
                    <td>{y.closed ? <span className="badge">Clôturé</span> : <span className="badge badge-ok">Ouvert</span>}</td>
                    {can(me, "settings", "validate") && (
                      <td className="text-right">
                        {!y.closed && (
                          <ActionForm
                            action={closeFiscalYear.bind(null, y.year)}
                            submitLabel="Clôturer"
                            className="inline"
                            confirm={`Clôturer définitivement l'exercice ${y.year} ? Cette opération ne peut pas être annulée.`}
                          >
                            {null}
                          </ActionForm>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {edit && (
            <ActionForm action={addFiscalYear} resetOnSuccess submitLabel="Ouvrir l'exercice" className="grid items-end gap-3 sm:grid-cols-[160px_auto]">
              <Field name="year" label="Année" type="number" min={2020} max={2100} required />
            </ActionForm>
          )}
        </Section>

        <Section id="depots" title="Dépôts" description="Le stock d'un dépôt Quarantaine n'est jamais disponible à la vente (SFD 5.2).">
          {list(
            "warehouse",
            warehouses.map((w) => ({ code: w.code, label: w.name, active: w.active, extra: w.quarantine ? "Quarantaine" : undefined })),
          )}
        </Section>

        <Section id="unites" title="Unités de mesure">
          {list("unit", units)}
        </Section>

        <Section id="paiements" title="Modes de paiement">
          {list("paymentMethod", methods)}
        </Section>

        <Section id="seuils" title="Seuils et alertes" description="Seuils de validation et délai d'alerte d'expiration. Valeurs de départ à ajuster par la direction.">
          <ActionForm action={saveThresholds}>
            <fieldset disabled={!edit} className="grid gap-4">
              {thresholds.map((t) => (
                <Field key={t.key} name={t.key} label={`${t.label} (${t.unit})`} defaultValue={Number(t.value).toString()} inputMode="decimal" />
              ))}
            </fieldset>
          </ActionForm>
        </Section>
      </div>
    </>
  );
}
