/** Pays ISO 3166-1 alpha-2 avec leur nom en français (données ICU de Node et du navigateur). */
const names = new Intl.DisplayNames(["fr"], { type: "region", fallback: "none" });
// Codes ICU qui ne sont pas des pays.
const PSEUDO = new Set(["AC", "CP", "CQ", "DG", "EA", "EU", "EZ", "IC", "QO", "TA", "UN", "XA", "XB", "ZZ"]);

const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
export const COUNTRIES: { code: string; name: string }[] = [...A]
  .flatMap((a) => [...A].map((b) => a + b))
  .filter((c) => !PSEUDO.has(c))
  // Écarte les codes obsolètes (DD, SU, YU…) : Intl les remplace par le code actuel.
  .filter((c) => new Intl.Locale(`und-${c}`).region === c)
  .map((code) => ({ code, name: names.of(code) }))
  .filter((c): c is { code: string; name: string } => Boolean(c.name) && c.name !== c.code)
  .sort((a, b) => a.name.localeCompare(b.name, "fr"));

const BY_CODE = new Map(COUNTRIES.map((c) => [c.code, c.name]));

export const countryName = (code: string) => BY_CODE.get(code) ?? code;
export const isCountry = (code: string) => BY_CODE.has(code);

/** Contrôle d'un IBAN (clé modulo 97). */
export function isValidIban(iban: string) {
  const s = iban.replace(/\s/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(s)) return false;
  const moved = (s.slice(4) + s.slice(0, 4)).replace(/[A-Z]/g, (ch) => String(ch.charCodeAt(0) - 55));
  let r = 0;
  for (const d of moved) r = (r * 10 + Number(d)) % 97;
  return r === 1;
}

/** RIB marocain : 24 chiffres, clé = 97 − (nombre des 22 premiers chiffres × 100 mod 97). */
export function isValidRib(rib: string) {
  const s = rib.replace(/\s/g, "");
  if (!/^\d{24}$/.test(s)) return false;
  let r = 0;
  for (const d of s.slice(0, 22) + "00") r = (r * 10 + Number(d)) % 97;
  return 97 - r === Number(s.slice(22));
}
