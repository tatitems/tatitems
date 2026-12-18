import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { db, schema, type Tx } from "@/db";
import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/authz";
import { todayMorocco } from "@/lib/lots";
import { thresholdValue } from "@/lib/settings";
import { payableInvoices } from "@/lib/supplier-payment";
import { SupplierPaymentForm } from "../payment-form";

export const metadata: Metadata = { title: "Nouveau paiement fournisseur" };

export default async function NewSupplierPaymentPage({ searchParams }: PageProps<"/finance/decaissements/nouveau">) {
  await requirePermission("payments", "create");
  const sp = await searchParams;
  const id = typeof sp.fournisseur === "string" ? sp.fournisseur : "";
  const [sup] = id ? await db.select().from(schema.supplier).where(eq(schema.supplier.id, id)) : [];
  if (!sup) notFound();
  const invoices = (await payableInvoices(db as unknown as Tx, sup.id)).map((i) => ({ id: i.id, number: i.number, supplierRef: i.supplierRef, dueDate: i.dueDate, currency: i.currency, left: i.left }));
  const accounts = await db.select({ id: schema.paymentAccount.id, name: schema.paymentAccount.name, kind: schema.paymentAccount.kind }).from(schema.paymentAccount).where(eq(schema.paymentAccount.active, true)).orderBy(asc(schema.paymentAccount.name));
  return (
    <>
      <PageHeader
        eyebrow="Finance"
        title={`Paiement à ${sup.tradeName}`}
        description="Seules les factures « bon à payer » sont proposées. Un paiement ne règle que des factures dans la même devise."
        actions={
          <Link href="/finance/decaissements" className="btn btn-ghost">
            Retour
          </Link>
        }
      />
      <SupplierPaymentForm supplierId={sup.id} invoices={invoices} accounts={accounts} today={todayMorocco()} threshold={await thresholdValue("supplier_payment", 20000)} />
    </>
  );
}
