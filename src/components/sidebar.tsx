"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { NavItem } from "@/lib/navigation";

type Props = { sections: { label: string; items: (NavItem & { available: boolean })[] }[] };

export function Sidebar({ sections }: Props) {
  const pathname = usePathname();
  // Entrée active : celle dont l'adresse est le plus long début du chemin (/stock/lots ne surligne pas /stock).
  const hrefs = sections.flatMap((s) => s.items.map((i) => i.href));
  const matches = (href: string) => (href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`));
  const best = hrefs.filter(matches).sort((a, b) => b.length - a.length)[0];
  const isActive = (href: string) => href === best;

  return (
    <nav aria-label="Menu principal" className="flex flex-col gap-5 text-sm">
      {sections.map((s) => (
        <div key={s.label}>
          <p className="eyebrow mb-2 px-3">{s.label}</p>
          <ul className="flex flex-col gap-0.5">
            {s.items.map((i) =>
              i.available ? (
                <li key={i.href}>
                  <Link
                    href={i.href}
                    aria-current={isActive(i.href) ? "page" : undefined}
                    className="block rounded-lg px-3 py-2 text-text-2 transition-colors hover:bg-surface-2 hover:text-text aria-[current=page]:bg-accent-soft aria-[current=page]:font-medium aria-[current=page]:text-accent"
                  >
                    {i.label}
                  </Link>
                </li>
              ) : (
                <li
                  key={i.href}
                  className="flex items-center justify-between px-3 py-2 text-text-3"
                  title={`Disponible en phase ${i.phase}`}
                >
                  <span>{i.label}</span>
                  <span className="text-[10px] tracking-wider">PHASE {i.phase}</span>
                </li>
              ),
            )}
          </ul>
        </div>
      ))}
    </nav>
  );
}
