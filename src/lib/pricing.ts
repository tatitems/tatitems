/**
 * Calculs de prix en centimes entiers (pas d'erreur d'arrondi des nombres à virgule).
 * Arrondi au centime le plus proche, demi vers le haut (SFD règle « arrondi à 2 décimales »).
 */
export function toCents(value: string | number): number {
  const s = String(value).trim().replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(s)) throw new Error(`Montant invalide : ${value}`);
  const [int, dec = ""] = s.replace("-", "").split(".");
  const third = Number(dec[2] ?? "0");
  let cents = Number(int) * 100 + Number((dec + "00").slice(0, 2)) + (third >= 5 ? 1 : 0);
  if (s.startsWith("-")) cents = -cents;
  return cents;
}

export const fromCents = (c: number) => (c / 100).toFixed(2);

/** Montant de TVA sur un montant HT, au taux en % (ex. "20.00"). */
export function vatCents(htCents: number, rate: string | number) {
  const bp = Math.round(Number(rate) * 100); // taux en centièmes de %
  return Math.round((htCents * bp) / 10000);
}

/** Prix TTC affiché sur la fiche produit. */
export function priceTtc(ht: string | number, rate: string | number) {
  const c = toCents(ht);
  return fromCents(c + vatCents(c, rate));
}

export function formatMad(value: string | number | null | undefined) {
  if (value == null || value === "") return "—";
  return new Intl.NumberFormat("fr-MA", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value)) + " MAD";
}
