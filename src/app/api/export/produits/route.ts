import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { can, getCurrentUser } from "@/lib/authz";
import { buildExport } from "@/lib/excel";
import { todayMorocco } from "@/lib/lots";

const TRACK: Record<string, string> = { none: "aucun", lot: "lot", serial: "série" };
const n = (v: string | null) => (v == null ? null : Number(v));

/** Export Excel du catalogue (SFD 5.1), dans le format du modèle d'import. Coûts seulement avec le droit « coûts ». */
export async function GET() {
  const user = await getCurrentUser();
  if (!user || !user.twoFactorEnabled || !can(user, "products", "export")) return new Response("Accès refusé", { status: 403 });
  const costs = user.permissions.has("special:costs");
  const rows = await db
    .select({ p: schema.product, category: schema.category.name, brand: schema.brand.name, rate: schema.taxRate.rate })
    .from(schema.product)
    .leftJoin(schema.category, eq(schema.category.id, schema.product.categoryId))
    .leftJoin(schema.brand, eq(schema.brand.id, schema.product.brandId))
    .leftJoin(schema.taxRate, eq(schema.taxRate.id, schema.product.taxRateId))
    .orderBy(asc(schema.product.reference));
  const headers = [
    { label: "Référence", width: 18 },
    { label: "Désignation", width: 36 },
    { label: "Catégorie", width: 24 },
    { label: "Marque" },
    { label: "Référence fabricant" },
    { label: "Code-barres" },
    { label: "Description", width: 30 },
    { label: "Prix de vente HT" },
    { label: "TVA (%)" },
    { label: "Unité" },
    ...(costs ? [{ label: "Prix d'achat HT" }, { label: "Coût moyen pondéré" }] : []),
    { label: "Stock minimum" },
    { label: "Stock maximum" },
    { label: "Suivi" },
    { label: "Péremption suivie" },
    { label: "Sur mesure" },
    { label: "Kit" },
    { label: "N° d'enregistrement" },
    { label: "Date d'enregistrement" },
    { label: "Actif" },
  ];
  const data = rows.map(({ p, category, brand, rate }) => [
    p.reference,
    p.designation,
    category,
    brand,
    p.manufacturerRef,
    p.barcode,
    p.description,
    n(p.salePrice),
    n(rate),
    p.unitCode,
    ...(costs ? [n(p.purchasePrice), n(p.avgCost)] : []),
    n(p.minStock),
    n(p.maxStock),
    TRACK[p.tracking] ?? p.tracking,
    p.expiryManaged ? "oui" : "non",
    p.customMade ? "oui" : "non",
    p.isKit ? "oui" : "non",
    p.regNumber,
    p.regDate,
    p.active ? "oui" : "non",
  ]);
  const body = await buildExport("Produits", headers, data);
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="catalogue-${todayMorocco()}.xlsx"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
