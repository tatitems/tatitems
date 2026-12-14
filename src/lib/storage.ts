import "server-only";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

/** Dossier des fichiers joints (photos, notices). Sur le VPS : volume Docker, inclus dans la sauvegarde. */
const ROOT = path.resolve(process.env.UPLOAD_DIR ?? "./uploads");

export const MAX_FILE_SIZE = 10 * 1024 * 1024;

export const ALLOWED: Record<string, { ext: string; kind: "photo" | "document" }> = {
  "image/jpeg": { ext: "jpg", kind: "photo" },
  "image/png": { ext: "png", kind: "photo" },
  "image/webp": { ext: "webp", kind: "photo" },
  "application/pdf": { ext: "pdf", kind: "document" },
};

// Signatures binaires : le type déclaré par le navigateur ne suffit pas.
function sniff(buf: Buffer): string | null {
  if (buf.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return "image/jpeg";
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.subarray(0, 4).toString("latin1") === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  if (buf.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  return null;
}

export async function saveUpload(file: File) {
  if (file.size === 0) throw new Error("Fichier vide.");
  if (file.size > MAX_FILE_SIZE) throw new Error("Fichier trop lourd (10 Mo au plus).");
  const buf = Buffer.from(await file.arrayBuffer());
  const mime = sniff(buf);
  if (!mime) throw new Error("Format refusé : JPEG, PNG, WebP ou PDF seulement.");
  const now = new Date();
  const key = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, "0")}/${randomUUID()}.${ALLOWED[mime].ext}`;
  const full = path.join(ROOT, key);
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, buf, { flag: "wx" });
  return { key, mime, size: buf.length, kind: ALLOWED[mime].kind };
}

function resolveKey(key: string) {
  const full = path.resolve(ROOT, key);
  if (!full.startsWith(ROOT + path.sep)) throw new Error("Chemin invalide.");
  return full;
}

export const readUpload = (key: string) => readFile(resolveKey(key));

export async function deleteUpload(key: string) {
  await unlink(resolveKey(key)).catch(() => undefined);
}
