import "server-only";
import ExcelJS from "exceljs";

/** Colonne d'un modèle Excel d'import (SFD 17.6 : import de modèles fournis, contrôlé avant la mise en service). */
export type Column = {
  key: string;
  label: string;
  required?: boolean;
  /** Explication donnée dans la feuille « Mode d'emploi ». */
  hint: string;
  example?: string;
  width?: number;
  /** Liste de valeurs proposée dans la cellule (validation Excel). */
  list?: string[];
};

export type SheetRow = { line: number; values: Record<string, string> };

export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 5000;

/** Compare des en-têtes sans tenir compte des accents, de la casse, des espaces ni de l'astérisque. */
export const normalize = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9%]+/g, "");

const pad = (n: number) => String(n).padStart(2, "0");

/** Valeur d'une cellule en texte : dates au format AAAA-MM-JJ, formules par leur résultat. */
export function cellText(v: ExcelJS.CellValue): string {
  if (v == null) return "";
  if (v instanceof Date) return `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`;
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(Math.round(v * 1e6) / 1e6);
  if (typeof v === "boolean") return v ? "oui" : "non";
  if (typeof v === "string") return v.trim();
  if (typeof v === "object") {
    if ("richText" in v) return v.richText.map((r) => r.text).join("").trim();
    if ("formula" in v || "sharedFormula" in v) return cellText((v as ExcelJS.CellFormulaValue).result as ExcelJS.CellValue);
    if ("text" in v) return String(v.text).trim();
    if ("error" in v) return "";
  }
  return String(v).trim();
}

export class ImportFileError extends Error {}

/** Lit la première feuille : la ligne 1 porte les en-têtes du modèle, les données commencent ligne 2. */
export async function readSheet(file: File, columns: Column[]): Promise<SheetRow[]> {
  if (!file.size) throw new ImportFileError("Choisissez un fichier Excel (.xlsx).");
  if (file.size > MAX_IMPORT_BYTES) throw new ImportFileError("Fichier trop lourd : 5 Mo au plus.");
  const buf = Buffer.from(await file.arrayBuffer());
  // Un .xlsx est une archive ZIP : signature PK.
  if (buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b) throw new ImportFileError("Ce fichier n'est pas un classeur Excel .xlsx (les anciens .xls sont à réenregistrer en .xlsx).");
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
  } catch {
    throw new ImportFileError("Classeur illisible : réenregistrez-le en .xlsx depuis Excel.");
  }
  const ws = wb.worksheets[0];
  if (!ws) throw new ImportFileError("Le classeur ne contient aucune feuille.");

  const header = ws.getRow(1);
  const byLabel = new Map(columns.map((c) => [normalize(c.label), c.key]));
  const colKey = new Map<number, string>();
  header.eachCell((cell, col) => {
    const k = byLabel.get(normalize(cellText(cell.value)));
    if (k) colKey.set(col, k);
  });
  const found = new Set(colKey.values());
  const missing = columns.filter((c) => c.required && !found.has(c.key)).map((c) => c.label);
  if (missing.length) throw new ImportFileError(`Colonnes obligatoires absentes de la ligne 1 : ${missing.join(", ")}. Partez du modèle à télécharger.`);

  const rows: SheetRow[] = [];
  for (let r = 2; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const values: Record<string, string> = Object.fromEntries(columns.map((c) => [c.key, ""]));
    let any = false;
    for (const [col, key] of colKey) {
      const t = cellText(row.getCell(col).value);
      values[key] = t;
      if (t) any = true;
    }
    if (!any) continue;
    rows.push({ line: r, values });
    if (rows.length > MAX_IMPORT_ROWS) throw new ImportFileError(`${MAX_IMPORT_ROWS} lignes au plus par fichier : découpez-le.`);
  }
  if (!rows.length) throw new ImportFileError("Aucune ligne de données sous les en-têtes.");
  return rows;
}

const HEAD_FILL: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0F172A" } };

/** Modèle vierge : en-têtes (les obligatoires suivis de *), listes de choix, et une feuille « Mode d'emploi ». */
export async function buildTemplate(title: string, columns: Column[]) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "TMS TATI";
  const ws = wb.addWorksheet(title, { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = columns.map((c) => ({ header: c.required ? `${c.label} *` : c.label, key: c.key, width: c.width ?? Math.max(14, c.label.length + 4) }));
  const head = ws.getRow(1);
  head.font = { bold: true, color: { argb: "FFFFFFFF" } };
  head.fill = HEAD_FILL;
  head.height = 22;
  columns.forEach((c, i) => {
    if (!c.list?.length) return;
    const letter = ws.getColumn(i + 1).letter;
    // Liste de choix sur 2 000 lignes (la validation Excel limite la liste à 255 caractères).
    const formula = `"${c.list.join(",")}"`;
    if (formula.length > 255) return;
    for (let r = 2; r <= 2001; r++) {
      ws.getCell(`${letter}${r}`).dataValidation = { type: "list", allowBlank: !c.required, formulae: [formula], showErrorMessage: true, errorTitle: c.label, error: `Choisissez : ${c.list.join(", ")}` };
    }
  });

  const help = wb.addWorksheet("Mode d'emploi");
  help.columns = [
    { header: "Colonne", key: "label", width: 28 },
    { header: "Obligatoire", key: "req", width: 12 },
    { header: "Contenu attendu", key: "hint", width: 80 },
    { header: "Exemple", key: "example", width: 28 },
  ];
  help.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  help.getRow(1).fill = HEAD_FILL;
  for (const c of columns) help.addRow({ label: c.label, req: c.required ? "oui" : "", hint: c.hint, example: c.example ?? "" });
  help.getColumn("hint").alignment = { wrapText: true, vertical: "top" };
  help.addRow({});
  help.addRow({ label: "Remplissez la première feuille, une ligne par élément, sans changer la ligne des en-têtes." });
  help.addRow({ label: "Le fichier est d'abord contrôlé : rien n'est enregistré tant qu'il reste une erreur." });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Classeur d'export simple : une feuille, en-têtes en gras. */
export async function buildExport(title: string, headers: { label: string; width?: number }[], rows: (string | number | null)[][]) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "TMS TATI";
  const ws = wb.addWorksheet(title, { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = headers.map((h) => ({ header: h.label, width: h.width ?? Math.max(12, h.label.length + 4) }));
  ws.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  ws.getRow(1).fill = HEAD_FILL;
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** « oui », « x », « 1 », « vrai »… → true ; vide → false ; sinon null (valeur non comprise). */
export function yesNo(v: string): boolean | null {
  const n = normalize(v);
  if (!n || ["non", "no", "0", "faux", "false", "n"].includes(n)) return false;
  if (["oui", "yes", "1", "vrai", "true", "x", "o", "y"].includes(n)) return true;
  return null;
}

/** Date saisie en AAAA-MM-JJ ou JJ/MM/AAAA → AAAA-MM-JJ ; vide → "" ; invalide → null. */
export function isoDate(v: string): string | null {
  if (!v) return "";
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  let y: number, mo: number, d: number;
  if (m) [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else {
    m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(v);
    if (!m) return null;
    [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  }
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${pad(mo)}-${pad(d)}`;
}
