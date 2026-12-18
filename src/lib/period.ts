/** Filtres de période du tableau de bord et des rapports (SFD 3 et 14), en jours civils marocains (AAAA-MM-JJ). */
export const PERIODS = { today: "Aujourd'hui", week: "Semaine", month: "Mois", quarter: "Trimestre", year: "Année", custom: "Période" } as const;
export type PeriodKey = keyof typeof PERIODS;
export const isPeriod = (p: string): p is PeriodKey => p in PERIODS;

const d = (day: string) => new Date(`${day}T00:00:00Z`);
const iso = (x: Date) => x.toISOString().slice(0, 10);
export const addDays = (day: string, n: number) => iso(new Date(d(day).getTime() + n * 864e5));
const valid = (s: string | undefined): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && iso(d(s)) === s;

/** Bornes incluses de la période ; la semaine commence le lundi. « custom » sans dates valides retombe sur le mois. */
export function periodRange(key: PeriodKey, today: string, from?: string, to?: string): { from: string; to: string } {
  const [y, m] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  const month = (yy: number, mm: number) => `${yy}-${String(mm).padStart(2, "0")}-01`;
  const lastOf = (yy: number, mm: number) => iso(new Date(Date.UTC(yy, mm, 0)));
  if (key === "today") return { from: today, to: today };
  if (key === "week") {
    const back = (d(today).getUTCDay() + 6) % 7;
    return { from: addDays(today, -back), to: addDays(today, 6 - back) };
  }
  if (key === "quarter") {
    const q = Math.floor((m - 1) / 3) * 3 + 1;
    return { from: month(y, q), to: lastOf(y, q + 2) };
  }
  if (key === "year") return { from: `${y}-01-01`, to: `${y}-12-31` };
  if (key === "custom" && valid(from) && valid(to) && from <= to) return { from, to };
  return { from: month(y, m), to: lastOf(y, m) };
}
