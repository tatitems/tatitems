"use client";
import { useEffect, useState, useTransition } from "react";
import { ActionForm, CheckField, Field, FieldError, SelectField, TextAreaField } from "@/components/action-form";
import { fmtQty, MOVEMENT_TYPES, type MovementType } from "@/lib/stock-types";
import { createMovement, productStockOptions } from "../../actions";

type Wh = { code: string; name: string; quarantine: boolean };
type Opts = Awaited<ReturnType<typeof productStockOptions>>;

const MANUAL = (Object.keys(MOVEMENT_TYPES) as MovementType[]).filter((t) => MOVEMENT_TYPES[t].manual);
const FAMILY_LABEL = { in: "Entrées", out: "Sorties", transfer: "Transferts" } as const;

export function MovementForm({
  products,
  warehouses,
  initialType,
  initialProduct,
  canCosts,
  canNegative,
  canApprove,
}: {
  products: { id: string; label: string }[];
  warehouses: Wh[];
  initialType: MovementType;
  initialProduct: string;
  canCosts: boolean;
  canNegative: boolean;
  canApprove: boolean;
}) {
  const [type, setType] = useState<MovementType>(initialType);
  const [productId, setProductId] = useState(initialProduct);
  const [opts, setOpts] = useState<Opts>(null);
  const [loading, startLoading] = useTransition();
  const def: { family: "in" | "out" | "transfer"; reason?: boolean; approval?: boolean } = MOVEMENT_TYPES[type];
  const release = type === "quarantine_release";
  const quarantine = warehouses.find((w) => w.quarantine)?.code ?? "";
  const [from, setFrom] = useState(release ? quarantine : "PRINC");

  useEffect(() => {
    if (!productId) return;
    startLoading(async () => setOpts(await productStockOptions(productId)));
  }, [productId]);

  const sources = (opts?.balances ?? []).filter((b) => b.warehouse === from && b.qty > 0);
  const tracking = opts?.tracking ?? "none";
  const isolate = type === "quarantine_in";
  const fromChoices = release ? warehouses.filter((w) => w.quarantine) : isolate ? warehouses.filter((w) => !w.quarantine) : warehouses;
  const toChoices = release ? warehouses.filter((w) => !w.quarantine) : isolate ? warehouses.filter((w) => w.quarantine) : type === "transfer_wh" ? warehouses.filter((w) => !w.quarantine) : warehouses;

  return (
    <ActionForm action={createMovement} submitLabel={def.approval && !canApprove ? "Envoyer pour validation" : "Enregistrer le mouvement"}>
      <section className="card grid gap-4 p-6 sm:grid-cols-2">
        <label className="field">
          <span>Type de mouvement</span>
          <select
            name="type"
            className="input"
            value={type}
            onChange={(e) => {
              const t = e.target.value as MovementType;
              setType(t);
              if (t === "quarantine_release") setFrom(quarantine);
              else if (from === quarantine && type === "quarantine_release") setFrom("PRINC");
            }}
          >
            {(["in", "out", "transfer"] as const).map((fam) => (
              <optgroup key={fam} label={FAMILY_LABEL[fam]}>
                {MANUAL.filter((t) => MOVEMENT_TYPES[t].family === fam).map((t) => (
                  <option key={t} value={t}>
                    {MOVEMENT_TYPES[t].label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Produit</span>
          <select name="productId" className="input" value={productId} onChange={(e) => setProductId(e.target.value)} required>
            <option value="">— Choisir —</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
          <FieldError name="productId" />
        </label>
        {def.approval && (
          <p className="rounded-lg bg-accent-soft p-3 text-sm sm:col-span-2">
            {canApprove
              ? "Ce type de mouvement exige la validation d'un responsable : votre enregistrement vaut validation."
              : "Ce type de mouvement exige la validation d'un responsable stock ou de la direction : le stock ne changera qu'après validation."}
          </p>
        )}
      </section>

      {productId && (
        <section className="card grid gap-4 p-6 sm:grid-cols-2">
          <h2 className="text-lg font-medium sm:col-span-2">
            {def.family === "in" ? "Entrée" : def.family === "out" ? "Sortie" : "Transfert"}
            {loading && <span className="ml-2 text-sm text-text-3">chargement du stock…</span>}
          </h2>

          {def.family !== "in" && (
            <>
              <label className="field">
                <span>Dépôt d&apos;origine</span>
                <select name="fromWarehouse" className="input" value={from} onChange={(e) => setFrom(e.target.value)}>
                  {fromChoices.map((w) => (
                    <option key={w.code} value={w.code}>
                      {w.name}
                    </option>
                  ))}
                </select>
                <FieldError name="fromWarehouse" />
              </label>
              <label className="field">
                <span>{tracking === "serial" ? "Numéro de série" : tracking === "lot" ? "Lot et emplacement" : "Emplacement"}</span>
                <select name="source" className="input" key={`${from}-${productId}`}>
                  {sources.length === 0 && <option value="|">{tracking === "none" ? "(aucun stock dans ce dépôt)" : "— aucun lot en stock ici —"}</option>}
                  {sources.map((b) => (
                    <option key={`${b.location}|${b.lotId ?? ""}`} value={`${b.location}|${b.lotId ?? ""}`}>
                      {[b.lot && `${tracking === "serial" ? "N°" : "Lot"} ${b.lot}`, b.expiry && `exp. ${b.expiry}`, b.location || "sans emplacement", `${fmtQty(b.qty)} en stock`, b.blocked && "BLOQUÉ"]
                        .filter(Boolean)
                        .join(" · ")}
                    </option>
                  ))}
                </select>
                {tracking === "lot" && sources.length > 1 && <small className="text-xs text-text-3">Proposé : le lot qui expire en premier.</small>}
                <FieldError name="source" />
              </label>
            </>
          )}

          {def.family !== "out" && type !== "transfer_loc" && (
            <SelectField
              name="toWarehouse"
              label="Dépôt de destination"
              options={toChoices.map((w) => ({ value: w.code, label: w.name }))}
              defaultValue={release ? "PRINC" : isolate ? quarantine : type === "transfer_wh" ? toChoices.find((w) => w.code !== from)?.code : "PRINC"}
              key={`to-${type}`}
            />
          )}
          {def.family !== "out" && (
            <Field name="toLocation" label={type === "transfer_loc" ? "Nouvel emplacement" : "Emplacement de destination"} placeholder="ex. Allée B, étagère 3" />
          )}

          {def.family === "in" && tracking === "lot" && (
            <>
              <Field name="lotNumber" label="Numéro de lot" required />
              <Field name="expiryDate" label="Date d'expiration" type="date" required={opts?.expiryManaged} />
              <Field name="mfgDate" label="Date de fabrication" type="date" />
            </>
          )}
          {def.family === "in" && tracking === "serial" ? (
            <>
              <div className="sm:col-span-2">
                <TextAreaField name="serials" label="Numéros de série (un par ligne)" required />
                <small className="text-xs text-text-3">Quantité = nombre de numéros saisis.</small>
              </div>
              {opts?.expiryManaged && <Field name="expiryDate" label="Date d'expiration" type="date" required />}
            </>
          ) : tracking === "serial" ? (
            <input type="hidden" name="quantity" value="1" />
          ) : (
            <Field name="quantity" label={`Quantité${opts ? ` (${opts.unit})` : ""}`} inputMode="decimal" required />
          )}

          {def.family === "in" && canCosts && (
            <Field
              name="unitCost"
              label="Coût unitaire (MAD)"
              inputMode="decimal"
              hint={type === "initial" ? "Vide : coût moyen actuel, sinon prix d'achat de la fiche" : "Vide : coût moyen actuel"}
            />
          )}
        </section>
      )}

      {productId && (
        <section className="card grid gap-4 p-6 sm:grid-cols-2">
          <Field name="reason" label={def.reason ? "Motif (obligatoire)" : "Motif"} required={def.reason} />
          <Field name="docRef" label="Document associé" placeholder="ex. PV de casse n° 12" />
          <div className="sm:col-span-2">
            <TextAreaField name="comment" label="Commentaire" rows={2} className="input min-h-16" />
          </div>
          {canNegative && def.family !== "in" && (
            <div className="sm:col-span-2">
              <CheckField
                name="allowNegative"
                label="Autoriser un stock négatif pour ce mouvement"
                hint="Administrateur seulement. À régulariser ensuite par une entrée."
              />
            </div>
          )}
        </section>
      )}
    </ActionForm>
  );
}
