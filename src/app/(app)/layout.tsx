import Link from "next/link";
import { Brand } from "@/components/brand";
import { Sidebar } from "@/components/sidebar";
import { SignOutButton } from "@/components/sign-out-button";
import { ThemeToggle } from "@/components/theme-toggle";
import { can, requireUser } from "@/lib/authz";
import { CURRENT_PHASE, NAVIGATION } from "@/lib/navigation";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const user = await requireUser();

  // N'affiche que les modules que l'utilisateur peut consulter ; ceux des phases suivantes restent grisés.
  const sections = NAVIGATION.map((s) => ({
    ...s,
    items: s.items
      .map((i) => ({ ...i, available: i.phase <= CURRENT_PHASE || Boolean(i.ready) }))
      .filter((i) => !i.available || can(user, i.module, "view") || i.href === "/"),
  })).filter((s) => s.items.length > 0);

  return (
    <div className="grid min-h-dvh grid-cols-1 lg:grid-cols-[260px_1fr]">
      <aside className="hidden border-r border-line bg-bg-2 lg:block">
        <div className="sticky top-0 flex h-dvh flex-col gap-6 overflow-y-auto px-3 py-5">
          <Link href="/" className="px-3">
            <Brand />
          </Link>
          <Sidebar sections={sections} />
        </div>
      </aside>
      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-10 flex items-center justify-between gap-4 border-b border-line bg-bg/80 px-6 py-3 backdrop-blur">
          <Link href="/" className="lg:hidden">
            <Brand />
          </Link>
          <div className="ml-auto flex items-center gap-3">
            <Link href="/mon-compte" className="hidden text-right text-sm sm:block">
              <span className="block font-medium text-text">{user.name}</span>
              <span className="block text-xs text-text-3">{user.roles.map((r) => r.name).join(", ") || "Aucun rôle"}</span>
            </Link>
            <ThemeToggle />
            <SignOutButton />
          </div>
        </header>
        <details className="border-b border-line px-6 py-3 lg:hidden">
          <summary className="cursor-pointer text-sm text-text-2">Menu</summary>
          <div className="mt-4">
            <Sidebar sections={sections} />
          </div>
        </details>
        <main className="mx-auto w-full max-w-[1200px] flex-1 px-6 py-8">{children}</main>
      </div>
    </div>
  );
}
