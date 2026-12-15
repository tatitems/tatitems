import type { Metadata } from "next";
import Link from "next/link";
import { asc, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm, Field, SelectField } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { can, requirePermission } from "@/lib/authz";
import { formatMad } from "@/lib/pricing";
import { saveAccount } from "../encaissements/actions";

export const metadata: Metadata = { title: "Comptes et caisses" };

export default async function AccountsPage() {
  const me = await requirePermission("payments", "view");
  const rows = await db
    .select({
      a: schema.paymentAccount,
      in: sql<string>`coalesce(sum(${schema.customerPayment.amount}) filter (where ${schema.customerPayment.status} = 'cashed'), 0)`,
      pending: sql<string>`coalesce(sum(${schema.customerPayment.amount}) filter (where ${schema.customerPayment.status} in ('received','deposited')), 0)`,
    })
    .from(schema.paymentAccount)
    .leftJoin(schema.customerPayment, eq(schema.customerPayment.accountId, schema.paymentAccount.id))
    .groupBy(schema.paymentAccount.id)
    .orderBy(asc(schema.paymentAccount.name));
  return (
    <>
      <PageHeader
        eyebrow="Finance"
        title="Comptes et caisses"
        description="Chaque paiement est rattaché à un compte bancaire ou à une caisse. Les décaissements s'ajouteront avec les paiements fournisseurs."
        actions={
          <Link href="/finance/encaissements" className="btn btn-ghost">
            Retour
          </Link>
        }
      />
      <div className="grid gap-6 xl:grid-cols-[1fr_320px]">
        <div className="card overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>Compte</th>
                <th>Type</th>
                <th className="text-right">Encaissé</th>
                <th className="text-right">En attente (chèques, effets)</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ a, in: cashed, pending }) => (
                <tr key={a.id}>
                  <td>{a.name}</td>
                  <td>{a.kind === "cash" ? "Caisse" : "Banque"}</td>
                  <td className="text-right">{formatMad(cashed)}</td>
                  <td className="text-right">{formatMad(pending)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {can(me, "payments", "edit") && (
          <section className="card p-5">
            <h2 className="mb-3 font-medium">Nouveau compte</h2>
            <ActionForm action={saveAccount} submitLabel="Créer le compte" resetOnSuccess className="flex flex-col gap-3">
              <Field name="name" label="Nom" required maxLength={80} />
              <SelectField name="kind" label="Type" options={[{ value: "bank", label: "Banque" }, { value: "cash", label: "Caisse" }]} />
            </ActionForm>
          </section>
        )}
      </div>
    </>
  );
}
