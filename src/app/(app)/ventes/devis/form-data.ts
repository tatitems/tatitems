import "server-only";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { customerDiscount } from "@/lib/quote";
import type { CustomerOpt, ProductOpt } from "./quote-form";

/** Listes du formulaire de devis : clients actifs (avec leur remise), produits actifs (kits compris) et taux de TVA. */
export async function quoteFormData() {
  const cs = await db
    .select({ c: schema.customer, catDiscount: schema.customerCategory.discountPct })
    .from(schema.customer)
    .leftJoin(schema.customerCategory, eq(schema.customerCategory.id, schema.customer.categoryId))
    .where(eq(schema.customer.active, true))
    .orderBy(asc(schema.customer.name));
  const customers: CustomerOpt[] = cs.map(({ c, catDiscount }) => ({
    id: c.id,
    label: `${c.name} (${c.code})`,
    discount: customerDiscount(c.discountPct, catDiscount),
    paymentTerms: c.paymentTerms,
    creditLimit: c.creditLimit == null ? null : Number(c.creditLimit),
  }));
  const prods = await db
    .select({ p: schema.product, rate: schema.taxRate.rate })
    .from(schema.product)
    .leftJoin(schema.taxRate, eq(schema.taxRate.id, schema.product.taxRateId))
    .where(eq(schema.product.active, true))
    .orderBy(asc(schema.product.reference));
  const products: ProductOpt[] = prods.map(({ p, rate }) => ({
    id: p.id,
    label: `${p.reference} – ${p.designation}${p.isKit ? " (kit)" : ""}`,
    salePrice: p.salePrice == null ? null : Number(p.salePrice),
    taxRate: Number(rate ?? 20),
    customMade: p.customMade,
  }));
  const taxRates = (await db.select().from(schema.taxRate).where(eq(schema.taxRate.active, true))).map((t) => Number(t.rate));
  return { customers, products, taxRates };
}
