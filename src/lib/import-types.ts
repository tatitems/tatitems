import type { ActionState } from "@/lib/action-state";

/** Compte rendu d'un contrôle ou d'un import Excel, ligne par ligne. */
export type ImportReport = {
  /** true : enregistré ; false : simple contrôle, ou import refusé à cause d'erreurs. */
  done: boolean;
  total: number;
  /** Lignes prêtes (contrôle) ou enregistrées (import). */
  ready: number;
  skipped: { line: number; label: string; reason: string }[];
  errors: { line: number; label: string; messages: string[] }[];
};

export type ImportState = ActionState & { report?: ImportReport };
