import type { ZodError } from "zod";

/** Résultat d'une action serveur, affiché par <ActionForm>. */
export type ActionState = {
  ok: boolean;
  message?: string;
  fieldErrors?: Record<string, string>;
  /** Donnée à montrer une seule fois (ex. mot de passe provisoire). */
  reveal?: { label: string; value: string };
};

export const initialState: ActionState = { ok: false };

export function fromZod(err: ZodError): ActionState {
  const fieldErrors: Record<string, string> = {};
  for (const issue of err.issues) {
    const k = issue.path.join(".");
    if (!fieldErrors[k]) fieldErrors[k] = issue.message;
  }
  return { ok: false, message: "Vérifiez les champs signalés.", fieldErrors };
}

export function failure(e: unknown): ActionState {
  const message = e instanceof Error ? e.message : "Une erreur est survenue.";
  return { ok: false, message };
}
