import "server-only";
import { asc, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { countryName } from "@/lib/countries";
import type { ProductOpt, SupplierOpt } from "./order-form";

/** Listes du formulaire de commande : fournisseurs actifs, produits achetables, devises et derniers taux. */
export async function orderFormData() {
  const sups = await db.select().from(schema.supplier).where(eq(schema.supplier.active, true)).orderBy(asc(schema.supplier.tradeName));
  const suppliers: SupplierOpt[] = sups.map((x) => ({
    id: x.id,
    label: `${x.tradeName} (${x.code}, ${countryName(x.country)})`,
    currency: x.currency,
    country: x.country,
    docLanguage: x.docLanguage,
    paymentTerms: x.paymentTerms,
  }));
  const prods = await db
    .select({ p: schema.product, rate: schema.taxRate.rate })
    .from(schema.product)
    .leftJoin(schema.taxRate, eq(schema.taxRate.id, schema.product.taxRateId))
    .where(eq(schema.product.active, true))
    .orderBy(asc(schema.product.reference));
  const products: ProductOpt[] = prods
    .filter(({ p }) => !p.isKit)
    .map(({ p, rate }) => ({
      id: p.id,
      label: `${p.reference} – ${p.designation}`,
      purchasePrice: p.purchasePrice == null ? null : Number(p.purchasePrice),
      taxRate: Number(rate ?? 0),
      tracking: p.tracking,
    }));
  const currencies = (await db.select().from(schema.currency).where(eq(schema.currency.active, true)).orderBy(asc(schema.currency.code))).map((c) => c.code);
  const rateRows = await db.selectDistinctOn([schema.exchangeRate.currency]).from(schema.exchangeRate).orderBy(schema.exchangeRate.currency, sql`${schema.exchangeRate.day} desc`);
  const rates = Object.fromEntries(rateRows.map((r) => [r.currency, { rate: Number(r.rateToMad), day: r.day }]));
  const taxRates = (await db.select().from(schema.taxRate).where(eq(schema.taxRate.active, true))).map((t) => Number(t.rate));
  const warehouses = (await db.select().from(schema.warehouse).where(eq(schema.warehouse.active, true)).orderBy(asc(schema.warehouse.name)))
    .filter((w) => !w.quarantine)
    .map((w) => ({ code: w.code, name: w.name }));
  return { suppliers, products, currencies, rates, taxRates, warehouses };
}
