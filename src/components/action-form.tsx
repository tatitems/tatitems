"use client";
import { createContext, startTransition, useActionState, useContext, useEffect, useRef } from "react";
import { initialState, type ActionState } from "@/lib/action-state";

const Ctx = createContext<ActionState>(initialState);

/**
 * Formulaire relié à une action serveur : messages, erreurs par champ, état d'envoi.
 * L'envoi passe par onSubmit (et non l'attribut action) pour que React ne vide pas
 * le formulaire : en cas d'erreur, la saisie reste à l'écran pour être corrigée.
 */
export function ActionForm({
  action,
  children,
  submitLabel = "Enregistrer",
  className = "flex flex-col gap-4",
  confirm,
  resetOnSuccess = false,
  noSubmit = false,
}: {
  action: (prev: ActionState, data: FormData) => Promise<ActionState>;
  children: React.ReactNode;
  submitLabel?: string;
  className?: string;
  confirm?: string;
  resetOnSuccess?: boolean;
  /** Lecture seule : pas de bouton d'envoi. */
  noSubmit?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, initialState);
  const ref = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state.ok && resetOnSuccess) ref.current?.reset();
  }, [state, resetOnSuccess]);

  return (
    <Ctx.Provider value={state}>
      <form
        ref={ref}
        className={className}
        onSubmit={(e) => {
          e.preventDefault();
          if (confirm && !window.confirm(confirm)) return;
          const data = new FormData(e.currentTarget);
          startTransition(() => formAction(data));
        }}
      >
        {children}
        {state.message && (
          <p role={state.ok ? "status" : "alert"} className={`text-sm ${state.ok ? "text-ok" : "text-err"}`}>
            {state.message}
          </p>
        )}
        {state.reveal && (
          <p className="rounded-lg bg-accent-soft p-3 text-sm">
            {state.reveal.label} : <code className="font-mono text-base text-accent">{state.reveal.value}</code>
            <span className="mt-1 block text-xs text-text-3">Transmettez-le à la personne : il ne sera plus affiché.</span>
          </p>
        )}
        <div hidden={noSubmit}>
          <button className="btn btn-primary" disabled={pending || noSubmit}>
            {pending ? "Enregistrement…" : submitLabel}
          </button>
        </div>
      </form>
    </Ctx.Provider>
  );
}

export function FieldError({ name }: { name: string }) {
  const err = useContext(Ctx).fieldErrors?.[name];
  return err ? <small className="text-xs text-err">{err}</small> : null;
}

export function SelectField({
  name,
  label,
  hint,
  options,
  empty,
  ...props
}: {
  name: string;
  label: string;
  hint?: string;
  options: { value: string | number; label: string }[];
  empty?: string;
} & React.SelectHTMLAttributes<HTMLSelectElement>) {
  const err = useContext(Ctx).fieldErrors?.[name];
  return (
    <label className="field">
      <span>{label}</span>
      <select className="input" name={name} aria-invalid={err ? true : undefined} {...props}>
        {empty !== undefined && <option value="">{empty}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {hint && !err && <small className="text-xs text-text-3">{hint}</small>}
      {err && <small className="text-xs text-err">{err}</small>}
    </label>
  );
}

export function TextAreaField({ name, label, ...props }: { name: string; label: string } & React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const err = useContext(Ctx).fieldErrors?.[name];
  return (
    <label className="field">
      <span>{label}</span>
      <textarea className="input min-h-28" name={name} aria-invalid={err ? true : undefined} {...props} />
      {err && <small className="text-xs text-err">{err}</small>}
    </label>
  );
}

export function CheckField({ name, label, hint, ...props }: { name: string; label: string; hint?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  const err = useContext(Ctx).fieldErrors?.[name];
  return (
    <label className="flex items-start gap-3 text-sm">
      <input type="checkbox" name={name} className="mt-1 size-4 accent-[var(--orange)]" {...props} />
      <span>
        {label}
        {hint && <span className="block text-xs text-text-3">{hint}</span>}
        {err && <span className="block text-xs text-err">{err}</span>}
      </span>
    </label>
  );
}

export function Field({
  name,
  label,
  hint,
  ...props
}: { name: string; label: string; hint?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  const state = useContext(Ctx);
  const err = state.fieldErrors?.[name];
  return (
    <label className="field">
      <span>{label}</span>
      <input className="input" name={name} aria-invalid={err ? true : undefined} {...props} />
      {hint && !err && <small className="text-xs text-text-3">{hint}</small>}
      {err && <small className="text-xs text-err">{err}</small>}
    </label>
  );
}
