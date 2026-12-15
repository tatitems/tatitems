import "server-only";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";

/** Listes des formulaires de charges : catégories, fournisseurs, moyens de paiement et responsables actifs. */
export async function expenseFormData() {
  const [categories, suppliers, methods, users] = await Promise.all([
    db.select().from(schema.expenseCategory).where(eq(schema.expenseCategory.active, true)).orderBy(asc(schema.expenseCategory.name)),
    db.select({ id: schema.supplier.id, name: schema.supplier.tradeName }).from(schema.supplier).where(eq(schema.supplier.active, true)).orderBy(asc(schema.supplier.tradeName)),
    db.select().from(schema.paymentMethod).where(eq(schema.paymentMethod.active, true)).orderBy(asc(schema.paymentMethod.label)),
    db.select({ id: schema.user.id, name: schema.user.name }).from(schema.user).where(eq(schema.user.active, true)).orderBy(asc(schema.user.name)),
  ]);
  return { categories, suppliers, methods, users };
}
export type ExpenseFormData = Awaited<ReturnType<typeof expenseFormData>>;
