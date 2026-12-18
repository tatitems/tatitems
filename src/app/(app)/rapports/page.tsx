import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { requireUser, can } from "@/lib/authz";
import { redirect } from "next/navigation";
import { REPORTS } from "@/lib/reports";

export const metadata: Metadata = { title: "Rapports" };

export default async function ReportsPage() {
  const user = await requireUser();
  if (!can(user, "reports")) redirect("/acces-refuse");
  const list = REPORTS.filter((r) => !r.costs || user.permissions.has("special:costs"));
  return (
    <>
      <PageHeader eyebrow="Rapports" title="Rapports" description="Chaque rapport se filtre par période et s'exporte en Excel." />
      <section className="grid gap-4 sm:grid-cols-2">
        {list.map((r) => (
          <Link key={r.id} href={`/rapports/${r.id}`} className="card group p-5 hover:border-accent">
            <p className="font-medium group-hover:text-accent">{r.label}</p>
            <p className="mt-1 text-sm text-text-2">{r.text}</p>
          </Link>
        ))}
      </section>
    </>
  );
}
