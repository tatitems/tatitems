/** Règles pures du CRM (SFD 12.2 et 12.3), sans accès à la base. */
export const STAGES = {
  new: { label: "Nouveau prospect", probability: 10 },
  first_contact: { label: "Premier contact", probability: 20 },
  need_identified: { label: "Besoin identifié", probability: 40 },
  offer_sent: { label: "Offre envoyée", probability: 60 },
  negotiation: { label: "Négociation", probability: 80 },
  won: { label: "Gagné", probability: 100 },
  lost: { label: "Perdu", probability: 0 },
} as const;
export type Stage = keyof typeof STAGES;
export const STAGE_ORDER = Object.keys(STAGES) as Stage[];
export const isStage = (s: string): s is Stage => s in STAGES;
export const isClosed = (s: string) => s === "won" || s === "lost";

export const PROSPECT_STATUS = {
  open: { label: "En cours", tone: "badge-accent" },
  converted: { label: "Devenu client", tone: "badge-ok" },
  lost: { label: "Perdu", tone: "" },
} as const;
export type ProspectStatus = keyof typeof PROSPECT_STATUS;

/** Téléphone marocain comparé sur ses 9 derniers chiffres (06…, +212 6…, 00212 6… sont le même numéro). */
export const phoneKey = (p: string) => {
  const d = p.replace(/\D/g, "");
  return d.length >= 9 ? d.slice(-9) : "";
};
export const emailKey = (e: string) => e.trim().toLowerCase();

/** Montant pondéré d'une opportunité ouverte : montant × probabilité. Une opportunité perdue ne pèse rien. */
export const weighted = (amount: number, probability: number) => Math.round(amount * probability) / 100;

/** Une opportunité gagnée passe à 100 %, perdue à 0 % ; sinon la probabilité de l'étape sert de valeur par défaut. */
export const probabilityFor = (stage: Stage, current?: number) => (stage === "won" || stage === "lost" || current == null ? STAGES[stage].probability : current);

export const ACTIVITY_TYPE = {
  call: "Appel",
  email: "Email",
  meeting: "Rendez-vous",
  visit: "Visite",
  followup: "Relance",
  note: "Note",
  task: "Tâche",
  training: "Inscription à une formation",
} as const;
export type ActivityType = keyof typeof ACTIVITY_TYPE;
export const isActivityType = (t: string): t is ActivityType => t in ACTIVITY_TYPE;

/** Une activité ouverte dont la date est passée est en retard ; « aujourd'hui » n'est pas en retard. */
export const activityState = (a: { status: string; dueDate: string }, today: string) => (a.status !== "open" ? a.status : a.dueDate < today ? "overdue" : a.dueDate === today ? "today" : "upcoming");
