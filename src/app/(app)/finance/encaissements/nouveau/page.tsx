import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { db, schema, type Tx } from "@/db";
import { PageHeader } from "@/components/page-header";
import { requirePermission } from "@/lib/authz";
import { openInvoices } from "@/lib/customer-payment";
import { todayMorocco } from "@/lib/lots";
import { PaymentForm } from "../payment-form";

export const metadata: Metadata = { title: "Nouveau paiement client" };

export default async function NewPaymentPage({ searchParams }: PageProps<"/finance/encaissements/nouveau">) {
  await requirePermission("payments", "create");
  const sp = await searchParams;
  const customerId = typeof sp.client === "string" ? sp.client : "";
  const [c] = customerId ? await db.select().from(schema.customer).where(eq(schema.customer.id, customerId)) : [];
  if (!c) notFound();
  const invoices = (await openInvoices(db as unknown as Tx, c.id)).map((i) => ({ id: i.id, number: i.number!, dueDate: i.dueDate, left: i.left }));
  const accounts = await db.select({ id: schema.paymentAccount.id, name: schema.paymentAccount.name, kind: schema.paymentAccount.kind }).from(schema.paymentAccount).where(eq(schema.paymentAccount.active, true)).orderBy(asc(schema.paymentAccount.name));
  return (
    <>
      <PageHeader
        eyebrow="Finance"
        title={`Paiement de ${c.name}`}
        description="Saisissez le paiement puis répartissez-le sur les factures. Ce qui n'est pas réparti reste en avance et s'affecte plus tard."
        actions={
          <Link href="/finance/encaissements" className="btn btn-ghost">
            Retour
          </Link>
        }
      />
      <PaymentForm customerId={c.id} invoices={invoices} accounts={accounts} today={todayMorocco()} />
    </>
  );
}
