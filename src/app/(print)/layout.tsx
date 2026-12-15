import { requireUser } from "@/lib/authz";

/** Documents à imprimer : page blanche, sans menu, toujours en clair. */
export default async function PrintLayout({ children }: { children: React.ReactNode }) {
  await requireUser();
  return <div className="print-doc min-h-dvh bg-white text-[#111]">{children}</div>;
}
